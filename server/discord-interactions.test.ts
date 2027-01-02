import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";
import { discordInteractionsHandler } from "./discord-interactions.ts";

class MockApiResponse {
  statusCode = 200;
  body: unknown;

  status(code: number): this {
    this.statusCode = code;
    return this;
  }

  json(body: unknown): this {
    this.body = body;
    return this;
  }
}

const now = 1_798_622_400_000;
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const publicKeyHex = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");

function signedRequest(payload: unknown, timestamp = String(Math.floor(now / 1000))) {
  const rawBody = Buffer.from(JSON.stringify(payload));
  const signature = sign(null, Buffer.concat([Buffer.from(timestamp), rawBody]), privateKey).toString("hex");
  return {
    method: "POST",
    headers: {
      "x-signature-ed25519": signature,
      "x-signature-timestamp": timestamp
    },
    rawBody
  };
}

const environment = {
  DISCORD_PUBLIC_KEY: publicKeyHex,
  DISCORD_ADMIN_USER_ID: "admin-discord-id",
  DISCORD_BOT_TOKEN: "bot-secret",
  DISCORD_CHANNEL_ID: "channel-id",
  RESEND_API_KEY: "test-key",
  RESEND_FROM_EMAIL: "noreply@example.jp",
  MATTI_APP_URL: "https://matti.example"
};

test("Discord endpoint verifies raw signatures, answers PING, and rejects stale signatures", async () => {
  let approvalCalls = 0;
  const dependencies = {
    environment,
    approve: async () => { approvalCalls++; return null; },
    reject: async () => false,
    send: fetch,
    now: () => now
  };
  const ping = new MockApiResponse();
  await discordInteractionsHandler(signedRequest({ type: 1 }), ping, dependencies);
  assert.equal(ping.statusCode, 200);
  assert.deepEqual(ping.body, { type: 1 });
  assert.equal(approvalCalls, 0);

  const stale = new MockApiResponse();
  await discordInteractionsHandler(signedRequest({ type: 1 }, "1"), stale, dependencies);
  assert.equal(stale.statusCode, 401);
});

test("Discord approval acknowledges clicks, approves once, and disables the button", async () => {
  let approvalCalls = 0;
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const dependencies = {
    environment,
    approve: async () => {
      approvalCalls++;
      return approvalCalls === 1 ? {
        expiresAt: "2026-12-31T00:00:00.000Z",
        setupUrl: "https://matti.example/setup-passphrase?token=manual-token",
        emailStatus: "failed" as const
      } : null;
    },
    reject: async () => false,
    send: async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init });
      return new Response(null, { status: 204 });
    },
    now: () => now
  };
  const interaction = {
    id: "interaction-id",
    token: "interaction-token",
    type: 3,
    application_id: "application-id",
    channel_id: "channel-id",
    user: { id: "admin-discord-id" },
    message: { id: "message-id", embeds: [{ fields: [] }] },
    data: { custom_id: "school-approve:12345678-1234-4234-8234-123456789012" }
  };

  for (let count = 0; count < 2; count++) {
    const response = new MockApiResponse();
    await discordInteractionsHandler(signedRequest(interaction), response, dependencies);
    assert.equal(response.statusCode, 200);
  }
  assert.equal(approvalCalls, 2);
  assert.equal(requests.filter(({ url }) => url.endsWith("/callback")).length, 2);
  const edits = requests.filter(({ init }) => init?.method === "PATCH");
  assert.equal(edits.length, 2);
  assert.deepEqual(JSON.parse(String(edits[0].init?.body)).components, []);
  assert.match(JSON.parse(String(edits[0].init?.body)).embeds[0].title, /承認済み/u);
  assert.match(JSON.parse(String(edits[1].init?.body)).embeds[0].title, /対応済み/u);
  const followups = requests.filter(({ url, init }) =>
    url.includes("/webhooks/application-id/interaction-token") && init?.method === "POST");
  assert.equal(followups.length, 2);
  const firstFollowup = JSON.parse(String(followups[0].init?.body)) as { content: string; flags: number };
  assert.equal(firstFollowup.flags, 64);
  assert.match(firstFollowup.content, /メール送信に失敗/u);
  assert.match(firstFollowup.content, /setup-passphrase\?token=manual-token/u);
});

test("Discord endpoint denies users other than the configured administrator", async () => {
  let approvalCalls = 0;
  const response = new MockApiResponse();
  await discordInteractionsHandler(signedRequest({
    id: "interaction-id",
    token: "interaction-token",
    type: 3,
    application_id: "application-id",
    channel_id: "channel-id",
    user: { id: "other-user" },
    message: { id: "message-id" },
    data: { custom_id: "school-approve:12345678-1234-4234-8234-123456789012" }
  }), response, {
    environment,
    approve: async () => { approvalCalls++; return null; },
    reject: async () => false,
    send: fetch,
    now: () => now
  });
  assert.equal(response.statusCode, 200);
  assert.equal(approvalCalls, 0);
  assert.equal((response.body as { data: { flags: number } }).data.flags, 64);
});

test("Discord rejection only changes a pending request and replies ephemerally", async () => {
  let rejectCalls = 0;
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const response = new MockApiResponse();
  await discordInteractionsHandler(signedRequest({
    id: "interaction-id",
    token: "interaction-token",
    type: 3,
    application_id: "application-id",
    channel_id: "channel-id",
    user: { id: "admin-discord-id" },
    message: { id: "message-id", embeds: [{ fields: [] }] },
    data: { custom_id: "school-reject:12345678-1234-4234-8234-123456789012" }
  }), response, {
    environment,
    approve: async () => null,
    reject: async () => { rejectCalls++; return true; },
    send: async (input, init) => {
      requests.push({ url: String(input), init });
      return new Response(null, { status: 204 });
    },
    now: () => now
  });
  assert.equal(rejectCalls, 1);
  const followup = requests.find(({ url }) => url.includes("/webhooks/application-id/interaction-token"));
  assert.match(String(followup?.init?.body), /申請を却下しました/u);
  assert.equal((JSON.parse(String(followup?.init?.body)) as { flags: number }).flags, 64);
});
