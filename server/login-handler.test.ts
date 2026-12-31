import assert from "node:assert/strict";
import test from "node:test";
import { loginHandler, type LoginHandlerDependencies } from "./login-handler.ts";
import type { User } from "../src/types.ts";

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
}

const user = {
  id: "profile-id",
  nickname: "MattiUser",
  schoolName: "Test School",
  bandName: "Test Band",
  tagline: "",
  part: "Gt",
  avatarColor: "#123abc",
  avatarId: "boy_guitar" as const,
  fiscalYear: 2026,
  role: "member" as const
};

const validBody = {
  schoolName: " Test School ",
  nickname: " MattiUser ",
  passphrase: "a-long-school-passphrase"
};

function dependencies(overrides: Partial<LoginHandlerDependencies> = {}): LoginHandlerDependencies {
  return {
    hash: (token) => `hashed-${token}`,
    loginWithPassphrase: async () => ({ user, expiresAt: "2099-01-01T00:00:00.000Z" }),
    createToken: () => "session-token",
    onLoggedIn: () => {},
    ...overrides
  };
}

test("login handler verifies school, nickname and passphrase, then returns a fresh session", async () => {
  const response = new MockResponse();
  let loginInput: Parameters<LoginHandlerDependencies["loginWithPassphrase"]>[0] | undefined;
  let loggedInUser: User | undefined;
  await loginHandler({ method: "POST", body: validBody }, response, dependencies({
    loginWithPassphrase: async (input) => {
      loginInput = input;
      return { user, expiresAt: "2099-01-01T00:00:00.000Z" };
    },
    onLoggedIn: (loggedIn) => { loggedInUser = loggedIn; }
  }));

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body, { token: "session-token", user });
  assert.deepEqual(loginInput, {
    schoolName: "Test School",
    nickname: "MattiUser",
    passphrase: validBody.passphrase,
    tokenHash: "hashed-session-token"
  });
  assert.equal(loggedInUser, user);
});

test("login handler returns a generic error for unrecognized credentials", async () => {
  const response = new MockResponse();
  await loginHandler({ method: "POST", body: validBody }, response, dependencies({
    loginWithPassphrase: async () => null
  }));

  assert.equal(response.statusCode, 401);
  assert.deepEqual(response.body, { error: "ニックネームまたは合言葉が正しくありません。" });
});

test("login handler rejects malformed input and unsupported methods", async () => {
  const invalidResponse = new MockResponse();
  await loginHandler({ method: "POST", body: { ...validBody, nickname: "invalid name" } }, invalidResponse, dependencies());
  assert.equal(invalidResponse.statusCode, 400);

  const methodResponse = new MockResponse();
  await loginHandler({ method: "GET", body: validBody }, methodResponse, dependencies());
  assert.equal(methodResponse.statusCode, 405);
  assert.equal(methodResponse.headers.get("allow"), "POST");
});
