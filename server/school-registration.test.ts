import assert from "node:assert/strict";
import test from "node:test";
import {
  createSchoolRegistrationWebhookBody,
  parseSchoolRegistration,
  schoolApprovalInviteExpiry
} from "./school-registration.ts";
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

test("Discord notification formats every field and disables mentions", () => {
  const application = parseSchoolRegistration({
    ...validApplication,
    schoolName: "軽音_*部* @everyone",
    activityMemo: "活動中\n次回ライブ予定"
  });
  assert.ok(application);
  const payload = createSchoolRegistrationWebhookBody(application);
  assert.deepEqual(payload.allowed_mentions, { parse: [] });
  assert.equal(payload.embeds[0].fields.length, 7);
  assert.equal(payload.embeds[0].fields[0].value, "軽音\\_\\*部\\* @everyone");
  assert.match(payload.embeds[0].fields[6].value, /次回ライブ予定/u);
});

test("school approval invitation expiry is exactly 30 minutes after issue time", () => {
  assert.equal(
    schoolApprovalInviteExpiry(new Date("2026-12-30T04:00:00.000Z")),
    "2026-12-30T04:30:00.000Z"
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
  const previousWebhook = process.env.DISCORD_WEBHOOK_URL;
  delete process.env.DISCORD_WEBHOOK_URL;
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
      persist: async (application) => { persistedApplication = application; },
      notifyDiscord: async () => { throw new Error("notification should not be called"); }
    });
    assert.equal(validResponse.statusCode, 201);
    assert.deepEqual(persistedApplication, { ...validApplication, schoolName: "桜高校" });
  } finally {
    if (previousWebhook === undefined) delete process.env.DISCORD_WEBHOOK_URL;
    else process.env.DISCORD_WEBHOOK_URL = previousWebhook;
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
  const previousWebhook = process.env.DISCORD_WEBHOOK_URL;
  process.env.DISCORD_WEBHOOK_URL = "https://discord.example/webhook";
  try {
    const response = new MockApiResponse();
    let persisted = false;
    let notifiedUrl = "";
    await schoolRegistrationHandler({
      method: "POST",
      headers: { host: "matti-silk.vercel.app", origin: "https://matti-silk.vercel.app" },
      body: validApplication
    }, response, {
      persist: async () => { persisted = true; },
      notifyDiscord: async (_application, webhookUrl) => {
        notifiedUrl = webhookUrl;
        return false;
      }
    });
    assert.equal(persisted, true);
    assert.equal(notifiedUrl, "https://discord.example/webhook");
    assert.equal(response.statusCode, 201);
  } finally {
    if (previousWebhook === undefined) delete process.env.DISCORD_WEBHOOK_URL;
    else process.env.DISCORD_WEBHOOK_URL = previousWebhook;
  }
});
