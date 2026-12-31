import assert from "node:assert/strict";
import test from "node:test";
import { debugFixture } from "./debug-fixture.ts";
import { joinHandler, type JoinHandlerDependencies } from "./join-handler.ts";

class MockResponse {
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

  json(body: unknown): void {
    this.body = body;
  }

  end(): void {}
}

const invitation = {
  id: "invite-id",
  code: "a".repeat(24),
  passphrase_hash: "passphrase-hash",
  school_registration_id: null,
  label: "test",
  school_name: "Test School",
  role: "member" as const,
  is_active: true,
  max_uses: 10,
  used_count: 0,
  created_at: "2026-01-01T00:00:00.000Z",
  expires_at: "2099-01-01T00:00:00.000Z"
};

const validBody = {
  inviteCode: "a".repeat(24),
  passphrase: "a-long-school-passphrase",
  nickname: "MattiUser",
  part: "Gt",
  avatarColor: "#123abc",
  avatarId: "boy_guitar",
  bandName: "Test Band",
  tagline: "Hello"
};

const joinedUser = {
  id: "user-id",
  nickname: validBody.nickname,
  schoolName: "Test School",
  bandName: validBody.bandName,
  tagline: validBody.tagline,
  part: validBody.part,
  avatarColor: validBody.avatarColor,
  avatarId: "boy_guitar" as const,
  fiscalYear: 2026,
  role: "member" as const
};

function dependencies(overrides: Partial<JoinHandlerDependencies> = {}): JoinHandlerDependencies {
  return {
    isRoomOpen: async () => true,
    isProfileSafe: async () => true,
    recordFilterDetection: async () => {},
    findInvitation: async () => invitation,
    getSchoolPassphraseHash: async () => null,
    verifyPassphrase: () => true,
    hashInviteCode: () => "hashed-code",
    hash: () => "hashed-token",
    joinWithInvitation: async () => ({
      user: joinedUser,
      expiresAt: "2099-01-01T00:00:00.000Z"
    }),
    createToken: () => "session-token",
    onJoined: () => {},
    ...overrides
  };
}

test("join handler validates an invite and returns a user session", async () => {
  const response = new MockResponse();
  let input: Parameters<JoinHandlerDependencies["joinWithInvitation"]>[0] | undefined;
  await joinHandler({ method: "POST", body: validBody }, response, dependencies({
    joinWithInvitation: async (joinInput) => {
      input = joinInput;
      return {
        user: joinedUser,
        expiresAt: "2099-01-01T00:00:00.000Z"
      };
    }
  }));

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body, {
    token: "session-token",
    user: joinedUser
  });
  assert.equal(input?.codeHash, "hashed-code");
  assert.equal(input?.tokenHash, "hashed-token");
  assert.equal(input?.avatarId, "boy_guitar");
});

test("join handler rejects unknown avatar IDs", async () => {
  const response = new MockResponse();
  await joinHandler({ method: "POST", body: { ...validBody, avatarId: "unknown" } }, response);
  assert.equal(response.statusCode, 400);
});

test("join handler rejects closed rooms and malformed payloads", async () => {
  const closedResponse = new MockResponse();
  await joinHandler({ method: "POST", body: validBody }, closedResponse, dependencies({ isRoomOpen: async () => false }));
  assert.equal(closedResponse.statusCode, 403);

  const invalidResponse = new MockResponse();
  await joinHandler({ method: "POST", body: "not-json" }, invalidResponse, dependencies());
  assert.equal(invalidResponse.statusCode, 400);
});

test("join handler verifies the school passphrase before creating a session", async () => {
  let joinedCount = 0;
  const schoolInvitation = { ...invitation, school_registration_id: "school-id" };
  const schoolDependencies = dependencies({
    findInvitation: async () => schoolInvitation,
    getSchoolPassphraseHash: async (registrationId) => {
      assert.equal(registrationId, "school-id");
      return "school-passphrase-hash";
    },
    verifyPassphrase: (passphrase, passphraseHash) =>
      passphrase === validBody.passphrase && passphraseHash === "school-passphrase-hash",
    joinWithInvitation: async () => {
      joinedCount++;
      return { user: joinedUser, expiresAt: "2099-01-01T00:00:00.000Z" };
    }
  });

  const accepted = new MockResponse();
  await joinHandler({ method: "POST", body: validBody }, accepted, schoolDependencies);
  assert.equal(accepted.statusCode, 200);
  assert.equal(joinedCount, 1);

  const rejected = new MockResponse();
  await joinHandler({ method: "POST", body: { ...validBody, passphrase: "incorrect-passphrase" } }, rejected, schoolDependencies);
  assert.equal(rejected.statusCode, 403);
  assert.equal(joinedCount, 1);
});

test("the debug fixture uses standard invite validation in development and production", async () => {
  const originalNodeEnv = process.env.NODE_ENV;
  try {
    for (const environment of ["development", "production"]) {
      process.env.NODE_ENV = environment;
      const response = new MockResponse();
      await joinHandler({
        method: "POST",
        body: { ...validBody, inviteCode: debugFixture.inviteCode }
      }, response, dependencies());
      assert.equal(response.statusCode, 200);
    }

    process.env.NODE_ENV = "development";
    const shortCodeResponse = new MockResponse();
    await joinHandler({
      method: "POST",
      body: { ...validBody, inviteCode: "DEBUG-MATTI-01" }
    }, shortCodeResponse, dependencies());
    assert.equal(shortCodeResponse.statusCode, 400);
  } finally {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  }
});