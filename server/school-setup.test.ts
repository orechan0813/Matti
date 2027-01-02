import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  approveSchoolRegistrationAndNotify,
  schoolSetupHandler
} from "./school-setup.ts";
import { hashInviteCode, verifyPassphrase, type SchoolApprovalEmailTargets } from "./supabase.ts";

const targets: SchoolApprovalEmailTargets = {
  setup_token_id: "abcdefab-cdef-4abc-8def-abcdefabcdef",
  registration_id: "12345678-1234-4234-8234-123456789012",
  school_name: "桜高校",
  club_name: "軽音楽部",
  source: "school",
  applicant_name: "山田 花子",
  applicant_email: "applicant@example.jp",
  advisor_email: "advisor@example.jp",
  tutti_admin_email: null
};

test("school registration can be claimed and emailed only once", async () => {
  let claimed = false;
  let sentCount = 0;
  let sentSetupUrl = "";
  let claimedSetupTokenId = "";
  const statuses: string[] = [];
  const dependencies = {
    environment: {
      RESEND_API_KEY: "test-key",
      RESEND_FROM_EMAIL: "noreply@example.jp",
      MATTI_APP_URL: "https://matti.example"
    },
    now: () => new Date("2026-12-30T04:00:00.000Z"),
    claim: async (input: { setupTokenHash: string; setupTokenId: string }) => {
      if (claimed) return null;
      claimed = true;
      assert.match(input.setupTokenHash, /^[0-9a-f]{64}$/u);
      claimedSetupTokenId = input.setupTokenId;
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
  assert.equal(new URL(sentSetupUrl).searchParams.get("challenge"), claimedSetupTokenId);
  assert.ok(token);
  assert.notEqual(hashInviteCode(token), token);
  assert.equal(results.find(Boolean)?.expiresAt, "2026-12-31T04:00:00.000Z");
  assert.equal(results.find(Boolean)?.emailStatus, "sent");
  assert.match(sentSetupUrl, /\/setup\?token=/u);
});

test("Tutti approval keeps the setup URL available when email is unconfigured", async () => {
  const statuses: string[] = [];
  let emailCalls = 0;
  const tuttiTargets = { ...targets, source: "tutti" as const, tutti_admin_email: "tutti-admin@example.jp" };
  const result = await approveSchoolRegistrationAndNotify(targets.registration_id, null, {
    environment: { MATTI_APP_URL: "https://matti.example" },
    now: () => new Date("2026-12-30T04:00:00.000Z"),
    claim: async () => tuttiTargets,
    sendEmail: async () => { emailCalls++; },
    updateNotificationStatus: async (_id, status) => { statuses.push(status); }
  });
  assert.equal(result?.emailStatus, "not_configured");
  assert.equal(emailCalls, 0);
  assert.deepEqual(statuses, ["failed"]);
  assert.match(result?.setupUrl || "", /^https:\/\/matti\.example\/setup-passphrase\?token=/u);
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
  challengeId: "abcdefab-cdef-4abc-8def-abcdefabcdef",
  passphrase: "school-passphrase-long",
  passphraseConfirm: "school-passphrase-long",
  maxUses: 100,
  expiresInDays: 90
};

const apiDependencies = (overrides: Partial<Parameters<typeof schoolSetupHandler>[2]> = {}) => ({
  initialize: async () => ({
    registrationId: targets.registration_id,
    schoolName: targets.school_name,
    clubName: targets.club_name,
    source: "school" as const,
    inviteId: "invite-id",
    maxUses: 100,
    expiresAt: "2027-03-30T04:00:00.000Z"
  }),
  inspect: async () => null,
  requestManagement: async () => null,
  manage: async () => ({ status: "invalid" as const, inviteId: null }),
  sendManagementEmail: async () => {},
  environment: {
    RESEND_API_KEY: "test-key",
    RESEND_FROM_EMAIL: "noreply@example.jp",
    MATTI_APP_URL: "https://matti.example"
  },
  now: () => new Date("2026-12-30T04:00:00.000Z"),
  ...overrides
});

test("school setup stores a scrypt school passphrase and returns the first invite once", async () => {
  const response = new MockApiResponse();
  let initializedInput: Parameters<NonNullable<Parameters<typeof schoolSetupHandler>[2]>["initialize"]>[0] | undefined;
  let tokenConsumed = false;
  await schoolSetupHandler({
    method: "POST",
    headers: { host: "matti.example", origin: "https://matti.example" },
    body: validSetup
  }, response, {
    ...apiDependencies(),
    initialize: async (input) => {
      initializedInput = input;
      if (tokenConsumed) return null;
      tokenConsumed = true;
      return {
        registrationId: targets.registration_id,
        schoolName: targets.school_name,
        clubName: targets.club_name,
        source: "school" as const,
        inviteId: "invite-id",
        maxUses: 100,
        expiresAt: "2027-03-30T04:00:00.000Z"
      };
    }
  });
  assert.equal(response.statusCode, 201);
  const result = response.body as { inviteCode: string; schoolName: string };
  assert.equal(result.schoolName, targets.school_name);
  assert.match(result.inviteCode, /^[ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789]{24}$/u);
  assert.ok(initializedInput);
  assert.equal(initializedInput.setupTokenHash, hashInviteCode(validSetup.setupToken));
  assert.equal(initializedInput.inviteCodeHash, hashInviteCode(result.inviteCode));
  assert.notEqual(initializedInput.passphraseHash, validSetup.passphrase);
  assert.equal(verifyPassphrase(validSetup.passphrase, initializedInput.passphraseHash), true);
  assert.equal(initializedInput.maxUses, 100);
  assert.equal(initializedInput.expiresAt, "2027-03-30T04:00:00.000Z");

  const repeated = new MockApiResponse();
  await schoolSetupHandler({ method: "POST", headers: {}, body: validSetup }, repeated, {
    ...apiDependencies(),
    initialize: async () => null
  });
  assert.equal(repeated.statusCode, 403);
});

test("Tutti setup preview returns its application identity only for a valid setup link", async () => {
  const response = new MockApiResponse();
  let inspectedHash = "";
  await schoolSetupHandler({
    method: "POST",
    headers: {},
    body: {
      operation: "inspect",
      setupToken: "a".repeat(43),
      challengeId: "abcdefab-cdef-4abc-8def-abcdefabcdef"
    }
  }, response, apiDependencies({
    inspect: async (input) => {
      inspectedHash = input.setupTokenHash;
      return { schoolName: "桜高校", clubName: "軽音楽部", source: "tutti" };
    }
  }));
  assert.equal(response.statusCode, 200);
  assert.equal(inspectedHash, hashInviteCode("a".repeat(43)));
  assert.deepEqual(response.body, {
    ok: true,
    schoolName: "桜高校",
    clubName: "軽音楽部",
    source: "tutti"
  });

  const invalid = new MockApiResponse();
  await schoolSetupHandler({
    method: "POST",
    headers: {},
    body: { operation: "inspect", setupToken: "a".repeat(43), challengeId: "abcdefab-cdef-4abc-8def-abcdefabcdef" }
  }, invalid, apiDependencies({ inspect: async () => null }));
  assert.equal(invalid.statusCode, 403);
});

test("Tutti setup issues a multi-use code with the fixed ten-year expiry", async () => {
  let initializeInput: Parameters<NonNullable<Parameters<typeof schoolSetupHandler>[2]>["initialize"]>[0] | undefined;
  const response = new MockApiResponse();
  const now = new Date("2026-12-30T04:00:00.000Z");
  await schoolSetupHandler({
    method: "POST",
    headers: {},
    body: { ...validSetup, tuttiSetup: true }
  }, response, apiDependencies({
    now: () => now,
    initialize: async (input) => {
      initializeInput = input;
      return {
        registrationId: targets.registration_id,
        schoolName: targets.school_name,
        clubName: targets.club_name,
        source: "tutti",
        inviteId: "invite-id",
        maxUses: 10_000,
        expiresAt: new Date(now.getTime() + 3650 * 24 * 60 * 60 * 1000).toISOString()
      };
    }
  }));
  assert.equal(response.statusCode, 201);
  assert.equal(initializeInput?.label, "Tutti専用招待コード");
  assert.equal(initializeInput?.maxUses, 10_000);
  assert.equal(Date.parse(initializeInput?.expiresAt || "") - now.getTime(), 3650 * 24 * 60 * 60 * 1000);
  assert.equal((response.body as { maxUses: number }).maxUses, 10_000);
});

test("school setup rejects malformed and cross-origin requests before consuming a token", async () => {
  let initializeCalls = 0;
  const dependencies = apiDependencies({
    initialize: async () => {
      initializeCalls++;
      return null;
    }
  });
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
  assert.equal(initializeCalls, 0);
});

test("management requests send a challenge URL but return the same response for unknown schools", async () => {
  let sentUrl = "";
  let mailCount = 0;
  const dependencies = apiDependencies({
    requestManagement: async (input) => {
      assert.match(input.tokenHash, /^[0-9a-f]{64}$/u);
      assert.notEqual(input.tokenHash, "plain-management-token");
      return targets;
    },
    sendManagementEmail: async (_application, url) => {
      sentUrl = url;
      mailCount++;
    }
  });
  const response = new MockApiResponse();
  await schoolSetupHandler({
    method: "POST",
    headers: { host: "matti.example" },
    body: { operation: "request", schoolName: targets.school_name, email: targets.applicant_email }
  }, response, dependencies);
  assert.equal(response.statusCode, 202);
  assert.equal(mailCount, 1);
  assert.equal(new URL(sentUrl).searchParams.get("manage"), "1");
  assert.ok(new URL(sentUrl).searchParams.get("challenge"));
  assert.ok(new URL(sentUrl).searchParams.get("token"));

  const unknown = new MockApiResponse();
  await schoolSetupHandler({
    method: "POST",
    headers: {},
    body: { operation: "request", schoolName: targets.school_name, email: targets.applicant_email }
  }, unknown, apiDependencies({ requestManagement: async () => null }));
  assert.equal(unknown.statusCode, response.statusCode);
  assert.deepEqual(unknown.body, response.body);
});

test("management token authorizes code rotation once and reports rate limits", async () => {
  let lastInput: Parameters<NonNullable<Parameters<typeof schoolSetupHandler>[2]>["manage"]>[0] | undefined;
  let operationCount = 0;
  const managementBody = {
    operation: "manage",
    token: "opaque-management-token",
    challengeId: "abcdefab-cdef-4abc-8def-abcdefabcdef",
    action: "rotate",
    confirmRotation: true,
    maxUses: 20,
    expiresInDays: 14
  };
  const dependencies = apiDependencies({
    manage: async (input) => {
      lastInput = input;
      operationCount++;
      return operationCount === 1
        ? { status: "ok", inviteId: "new-invite" }
        : { status: "limit", inviteId: null };
    }
  });
  const response = new MockApiResponse();
  await schoolSetupHandler({ method: "POST", headers: {}, body: managementBody }, response, dependencies);
  assert.equal(response.statusCode, 201);
  const result = response.body as { inviteCode: string };
  assert.match(result.inviteCode, /^[ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789]{24}$/u);
  assert.equal(lastInput?.action, "rotate");
  assert.equal(lastInput?.tokenHash, hashInviteCode(managementBody.token));
  assert.equal(lastInput?.inviteCodeHash, hashInviteCode(result.inviteCode));
  assert.equal(lastInput?.passphraseHash, null);
  assert.equal(lastInput?.maxUses, managementBody.maxUses);
  assert.equal(lastInput?.expiresAt, "2027-01-13T04:00:00.000Z");

  const unconfirmed = new MockApiResponse();
  await schoolSetupHandler({
    method: "POST",
    headers: {},
    body: { ...managementBody, confirmRotation: false }
  }, unconfirmed, dependencies);
  assert.equal(unconfirmed.statusCode, 400);
  assert.equal(operationCount, 1);

  const limited = new MockApiResponse();
  await schoolSetupHandler({ method: "POST", headers: {}, body: managementBody }, limited, dependencies);
  assert.equal(limited.statusCode, 429);
  assert.equal((limited.body as { inviteCode?: string }).inviteCode, undefined);
});

test("management passphrase changes never return a code and pass only its scrypt hash", async () => {
  let sentPassphraseHash: string | null = null;
  const response = new MockApiResponse();
  await schoolSetupHandler({
    method: "POST",
    headers: {},
    body: {
      operation: "manage",
      token: "opaque-management-token",
      challengeId: "abcdefab-cdef-4abc-8def-abcdefabcdef",
      action: "change_passphrase",
      passphrase: "new-school-passphrase",
      passphraseConfirm: "new-school-passphrase"
    }
  }, response, apiDependencies({
    manage: async (input) => {
      sentPassphraseHash = input.passphraseHash;
      return { status: "ok", inviteId: null };
    }
  }));
  assert.equal(response.statusCode, 200);
  assert.equal((response.body as { inviteCode?: string }).inviteCode, undefined);
  assert.ok(sentPassphraseHash);
  assert.notEqual(sentPassphraseHash, "new-school-passphrase");
  assert.equal(verifyPassphrase("new-school-passphrase", sentPassphraseHash), true);
});

test("migration keeps rotation, attempt, and issuance limits in the transaction RPC", async () => {
  const migration = await readFile(new URL("../db/supabase_migration.sql", import.meta.url), "utf8");
  assert.match(migration, /weekly_limit CONSTANT INTEGER := 2/u);
  assert.match(migration, /monthly_limit CONSTANT INTEGER := 5/u);
  assert.match(migration, /failed_attempts = failed_attempts \+ 1/u);
  assert.match(migration, /failed_attempts < 5/u);
  assert.match(migration, /SET is_active = false[\s\S]*?school_registration_id = token_row\.registration_id/u);
  assert.match(migration, /INTERVAL '7 days'[\s\S]*?weekly_limit/u);
  assert.match(migration, /INTERVAL '30 days'[\s\S]*?monthly_limit/u);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.matti_room_overrides/u);
  assert.match(migration, /CHECK \(action IN \('open', 'close'\)\)/u);
  assert.match(migration, /'matti_room_overrides'/u);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'school'/u);
  assert.match(migration, /CREATE FUNCTION public\.matti_get_school_setup_info/u);
  assert.match(migration, /registration_source = 'tutti'[\s\S]*?INTERVAL '3650 days'/u);
  assert.match(migration, /Tutti専用招待コード/u);
});
