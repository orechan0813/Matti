import assert from "node:assert/strict";
import test from "node:test";
import {
  approveSchoolRegistrationAndNotify,
  schoolSetupHandler
} from "./school-setup.ts";
import { hashInviteCode, type SchoolApprovalEmailTargets } from "./supabase.ts";
import type { User } from "../src/types.ts";

const targets: SchoolApprovalEmailTargets = {
  registration_id: "12345678-1234-4234-8234-123456789012",
  school_name: "桜高校",
  applicant_name: "山田 花子",
  applicant_email: "applicant@example.jp",
  advisor_email: "advisor@example.jp"
};

test("school registration can be claimed and emailed only once", async () => {
  let claimed = false;
  let sentCount = 0;
  let sentSetupUrl = "";
  const statuses: string[] = [];
  const dependencies = {
    environment: {
      RESEND_API_KEY: "test-key",
      RESEND_FROM_EMAIL: "noreply@example.jp",
      MATTI_APP_URL: "https://matti.example"
    },
    now: () => new Date("2026-12-30T04:00:00.000Z"),
    claim: async (input: { setupTokenHash: string }) => {
      if (claimed) return null;
      claimed = true;
      assert.match(input.setupTokenHash, /^[0-9a-f]{64}$/u);
      return targets;
    },
    sendEmail: async (_application: SchoolApprovalEmailTargets, setupUrl: string) => {
      sentCount++;
      sentSetupUrl = setupUrl;
    },
    updateNotificationStatus: async (_registrationId: string, status: "sent" | "failed") => {
      statuses.push(status);
    }
  };
  const results = await Promise.all([
    approveSchoolRegistrationAndNotify(targets.registration_id, "admin-id", dependencies),
    approveSchoolRegistrationAndNotify(targets.registration_id, null, dependencies)
  ]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(sentCount, 1);
  assert.deepEqual(statuses, ["sent"]);
  const token = new URL(sentSetupUrl).searchParams.get("token");
  assert.ok(token);
  assert.notEqual(hashInviteCode(token), token);
  assert.equal(results.find(Boolean)?.expiresAt, "2026-12-31T04:00:00.000Z");
});

class MockApiResponse {
  statusCode = 200;
  headers = new Map<string, string>();
  body: unknown;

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
}

const validSetup = {
  setupToken: "a".repeat(43),
  nickname: "花子",
  avatarColor: "#83b8e3",
  part: "Gt",
  bandName: "放課後セッションズ",
  tagline: "音楽が好き"
};

const user: User = {
  id: "user-id",
  nickname: "花子",
  schoolName: "桜高校",
  bandName: "放課後セッションズ",
  tagline: "音楽が好き",
  part: "Gt",
  avatarColor: "#83b8e3",
  fiscalYear: 2026,
  role: "member"
};

test("school setup validates the profile and completes with hashed one-time credentials", async () => {
  const response = new MockApiResponse();
  let completedInput: unknown;
  await schoolSetupHandler({
    method: "POST",
    headers: { host: "matti.example", origin: "https://matti.example" },
    body: validSetup
  }, response, {
    complete: async (input) => {
      completedInput = input;
      return { user, expiresAt: "2027-01-06T04:00:00.000Z" };
    },
    isProfileSafe: async () => true,
    recordUnsafeProfile: async () => {}
  });
  assert.equal(response.statusCode, 201);
  const sessionToken = (response.body as { token: string }).token;
  assert.match(sessionToken, /^[A-Za-z0-9_-]{43}$/u);
  assert.deepEqual(completedInput, {
    nickname: "花子",
    avatar: "#83b8e3",
    part: "Gt",
    favoriteBand: "放課後セッションズ",
    bio: "音楽が好き",
    setupTokenHash: hashInviteCode(validSetup.setupToken),
    sessionTokenHash: hashInviteCode(sessionToken)
  });
});

test("school setup rejects malformed and cross-origin requests before consuming a token", async () => {
  let completionCalls = 0;
  const dependencies = {
    complete: async () => {
      completionCalls++;
      return { user, expiresAt: "" };
    },
    isProfileSafe: async () => true,
    recordUnsafeProfile: async () => {}
  };
  const malformedResponse = new MockApiResponse();
  await schoolSetupHandler({
    method: "POST",
    headers: { host: "matti.example" },
    body: { ...validSetup, setupToken: "invalid" }
  }, malformedResponse, dependencies);
  assert.equal(malformedResponse.statusCode, 400);

  const originResponse = new MockApiResponse();
  await schoolSetupHandler({
    method: "POST",
    headers: { host: "matti.example", origin: "https://attacker.example" },
    body: validSetup
  }, originResponse, dependencies);
  assert.equal(originResponse.statusCode, 403);
  assert.equal(completionCalls, 0);
});
