import assert from "node:assert/strict";
import test from "node:test";
import {
  createSchoolRegistrationBotMessage,
  createSchoolRegistrationWebhookBody,
  forwardSchoolRegistration,
  parseSchoolRegistration
} from "./school-registration.ts";
import { schoolSetupTokenExpiry } from "./school-setup.ts";
import { schoolRegistrationHandler } from "./school-registration-handler.ts";

const validApplication = {
  schoolName: "  桜高校  ",
  clubName: "軽音楽部",
  applicantName: "山田 花子",
  applicantRole: "顧問",
  email: "teacher@example.jp",
  advisorEmail: "advisor@example.jp",
  activityMemo: "週2回活動しています。"
};

test("school registration validates required fields and normalizes whitespace", () => {
  assert.deepEqual(parseSchoolRegistration(validApplication), {
    ...validApplication,
    source: "school",
    schoolName: "桜高校"
  });
  assert.equal(parseSchoolRegistration({ ...validApplication, applicantRole: " " }), null);
  assert.equal(parseSchoolRegistration({ ...validApplication, email: "not-an-email" }), null);
  assert.equal(parseSchoolRegistration({ ...validApplication, advisorEmail: "not-an-email" }), null);
});

test("school registration rejects oversized fields and invalid optional memo values", () => {
  assert.equal(parseSchoolRegistration({ ...validApplication, schoolName: "学".repeat(101) }), null);
  assert.equal(parseSchoolRegistration({ ...validApplication, activityMemo: "メ".repeat(1001) }), null);
  assert.equal(parseSchoolRegistration({ ...validApplication, activityMemo: 42 }), null);
  assert.equal(parseSchoolRegistration({ ...validApplication, applicantName: "name\nother" }), null);
});

test("Tutti school applications validate and retain the manager email separately", () => {
  const application = parseSchoolRegistration({
    source: "tutti",
    schoolName: " 桜高校 ",
    clubName: " 軽音楽部 ",
    tuttiAdminEmail: " admin@example.jp ",
    activityMemo: "確認事項"
  });
  assert.deepEqual(application, {
    source: "tutti",
    schoolName: "桜高校",
    clubName: "軽音楽部",
    applicantName: "Tutti管理者",
    applicantRole: "Tutti管理者",
    email: "admin@example.jp",
    advisorEmail: "admin@example.jp",
    activityMemo: "確認事項",
    tuttiAdminEmail: "admin@example.jp"
  });
  assert.equal(parseSchoolRegistration({ source: "tutti", schoolName: "桜高校", clubName: "軽音楽部", tuttiAdminEmail: "bad" }), null);
});

test("Discord notification formats every field and disables mentions", () => {
  const application = parseSchoolRegistration({
    ...validApplication,
    schoolName: "軽音_*部* @everyone",
    activityMemo: "活動中\n次回ライブ予定"
  });
  assert.ok(application);
  const payload = createSchoolRegistrationWebhookBody(application);
  assert.deepEqual(payload.allowed_mentions, { parse: [] });
  assert.equal(payload.embeds[0].fields.length, 8);
  assert.equal(payload.embeds[0].fields[1].value, "軽音\\_\\*部\\* @everyone");
  assert.match(payload.embeds[0].fields[7].value, /次回ライブ予定/u);
  const botMessage = createSchoolRegistrationBotMessage(application, "12345678-1234-4234-8234-123456789012");
  assert.equal(botMessage.components[0].components[0].custom_id, "school-approve:12345678-1234-4234-8234-123456789012");
  assert.equal(botMessage.components[0].components[1].custom_id, "school-reject:12345678-1234-4234-8234-123456789012");
  const longMemo = createSchoolRegistrationWebhookBody({
    ...application,
    activityMemo: "*".repeat(1000)
  }).embeds[0].fields[7].value;
  assert.ok(Array.from(longMemo).length <= 1024);
});

test("Tutti Discord notification includes only its dedicated administrator contact", () => {
  const application = parseSchoolRegistration({
    source: "tutti",
    schoolName: "桜高校",
    clubName: "軽音楽部",
    tuttiAdminEmail: "admin@example.jp"
  });
  assert.ok(application);
  const fields = createSchoolRegistrationWebhookBody(application).embeds[0].fields;
  assert.deepEqual(fields.map((field) => field.name), ["申請種別", "学校名", "部活名", "Tutti管理者メール", "活動状況・補足メモ"]);
  assert.equal(fields[3].value, "admin@example.jp");
});

test("Discord Bot API posts a button with the saved registration ID", async () => {
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const sent = await forwardSchoolRegistration(
    parseSchoolRegistration(validApplication)!,
    "12345678-1234-4234-8234-123456789012",
    { DISCORD_BOT_TOKEN: "bot-secret", DISCORD_CHANNEL_ID: "channel-id" },
    async (input, init) => {
      requests.push({ url: String(input), init });
      return new Response(null, { status: 200 });
    }
  );
  assert.equal(sent, true);
  assert.equal(requests[0].url, "https://discord.com/api/v10/channels/channel-id/messages");
  assert.equal(new Headers(requests[0].init?.headers).get("authorization"), "Bot bot-secret");
  assert.match(String(requests[0].init?.body), /school-approve:12345678-1234-4234-8234-123456789012/u);
});

test("school setup token expiry is exactly 24 hours after issue time", () => {
  assert.equal(
    schoolSetupTokenExpiry(new Date("2026-12-30T04:00:00.000Z")),
    "2026-12-31T04:00:00.000Z"
  );
});

class MockApiResponse {
  statusCode = 200;
  headers = new Map<string, string>();
  body: unknown;
  ended = false;

  setHeader(name: string, value: string): void {
    this.headers.set(name.toLowerCase(), value);
  }

  status(code: number): this {
    this.statusCode = code;
    return this;
  }

  json(body: unknown): this {
    this.body = body;
    return this;
  }

  end(): this {
    this.ended = true;
    return this;
  }
}

test("Vercel API answers same-origin preflight and denies an untrusted origin", async () => {
  const allowedResponse = new MockApiResponse();
  await schoolRegistrationHandler({
    method: "OPTIONS",
    headers: { host: "matti-silk.vercel.app", origin: "https://matti-silk.vercel.app" }
  }, allowedResponse);
  assert.equal(allowedResponse.statusCode, 204);
  assert.equal(allowedResponse.headers.get("access-control-allow-origin"), "https://matti-silk.vercel.app");

  const deniedResponse = new MockApiResponse();
  await schoolRegistrationHandler({
    method: "OPTIONS",
    headers: { host: "matti-silk.vercel.app", origin: "https://untrusted.example" }
  }, deniedResponse);
  assert.equal(deniedResponse.statusCode, 403);
});

test("Vercel API persists valid submissions even when Discord notification is not configured", async () => {
  const previousToken = process.env.DISCORD_BOT_TOKEN;
  const previousChannel = process.env.DISCORD_CHANNEL_ID;
  delete process.env.DISCORD_BOT_TOKEN;
  delete process.env.DISCORD_CHANNEL_ID;
  try {
    const invalidResponse = new MockApiResponse();
    await schoolRegistrationHandler({
      method: "POST",
      headers: { host: "matti-silk.vercel.app", origin: "https://matti-silk.vercel.app" },
      body: { schoolName: "" }
    }, invalidResponse);
    assert.equal(invalidResponse.statusCode, 400);

    const validResponse = new MockApiResponse();
    let persistedApplication: unknown;
    await schoolRegistrationHandler({
      method: "POST",
      headers: { host: "matti-silk.vercel.app", origin: "https://matti-silk.vercel.app" },
      body: validApplication
    }, validResponse, {
      persist: async (application) => { persistedApplication = application; return "registration-id"; },
      notifyDiscord: async () => { throw new Error("notification should not be called"); }
    });
    assert.equal(validResponse.statusCode, 201);
    assert.deepEqual(persistedApplication, { ...validApplication, source: "school", schoolName: "桜高校" });
  } finally {
    if (previousToken === undefined) delete process.env.DISCORD_BOT_TOKEN;
    else process.env.DISCORD_BOT_TOKEN = previousToken;
    if (previousChannel === undefined) delete process.env.DISCORD_CHANNEL_ID;
    else process.env.DISCORD_CHANNEL_ID = previousChannel;
  }
});

test("Vercel API does not acknowledge a submission when persistence fails", async () => {
  const response = new MockApiResponse();
  await schoolRegistrationHandler({
    method: "POST",
    headers: { host: "matti-silk.vercel.app", origin: "https://matti-silk.vercel.app" },
    body: validApplication
  }, response, {
    persist: async () => { throw new Error("database unavailable"); },
    notifyDiscord: async () => { throw new Error("notification should not be called"); }
  });
  assert.equal(response.statusCode, 503);
});

test("Vercel API keeps a persisted application accepted when Discord delivery fails", async () => {
  const previousToken = process.env.DISCORD_BOT_TOKEN;
  const previousChannel = process.env.DISCORD_CHANNEL_ID;
  process.env.DISCORD_BOT_TOKEN = "bot-token";
  process.env.DISCORD_CHANNEL_ID = "channel-id";
  try {
    const response = new MockApiResponse();
    let persisted = false;
    let notifiedRegistrationId = "";
    await schoolRegistrationHandler({
      method: "POST",
      headers: { host: "matti-silk.vercel.app", origin: "https://matti-silk.vercel.app" },
      body: validApplication
    }, response, {
      persist: async () => { persisted = true; return "registration-id"; },
      notifyDiscord: async (_application, registrationId) => {
        notifiedRegistrationId = registrationId;
        return false;
      }
    });

    test("Vercel API persists and notifies a Tutti application with its source and registered admin email", async () => {
      const previousToken = process.env.DISCORD_BOT_TOKEN;
      const previousChannel = process.env.DISCORD_CHANNEL_ID;
      process.env.DISCORD_BOT_TOKEN = "bot-token";
      process.env.DISCORD_CHANNEL_ID = "channel-id";
      try {
        const response = new MockApiResponse();
        let persistedSource = "";
        let notifiedEmail = "";
        await schoolRegistrationHandler({
          method: "POST",
          headers: { host: "matti-silk.vercel.app", origin: "https://matti-silk.vercel.app" },
          body: {
            source: "tutti",
            schoolName: "桜高校",
            clubName: "軽音楽部",
            tuttiAdminEmail: "tutti-admin@example.jp"
          }
        }, response, {
          persist: async (application) => {
            persistedSource = application.source;
            notifiedEmail = application.tuttiAdminEmail || "";
            return "tutti-registration-id";
          },
          notifyDiscord: async (application) => {
            assert.equal(application.source, "tutti");
            return true;
          }
        });
        assert.equal(response.statusCode, 201);
        assert.equal(persistedSource, "tutti");
        assert.equal(notifiedEmail, "tutti-admin@example.jp");
      } finally {
        if (previousToken === undefined) delete process.env.DISCORD_BOT_TOKEN;
        else process.env.DISCORD_BOT_TOKEN = previousToken;
        if (previousChannel === undefined) delete process.env.DISCORD_CHANNEL_ID;
        else process.env.DISCORD_CHANNEL_ID = previousChannel;
      }
    });
    assert.equal(persisted, true);
    assert.equal(notifiedRegistrationId, "registration-id");
    assert.equal(response.statusCode, 201);
  } finally {
    if (previousToken === undefined) delete process.env.DISCORD_BOT_TOKEN;
    else process.env.DISCORD_BOT_TOKEN = previousToken;
    if (previousChannel === undefined) delete process.env.DISCORD_CHANNEL_ID;
    else process.env.DISCORD_CHANNEL_ID = previousChannel;
  }
});
