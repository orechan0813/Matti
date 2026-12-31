import assert from "node:assert/strict";
import test from "node:test";
import { roomStateHandler, type RoomStateHandlerDependencies } from "./room-state-handler.ts";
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

  end(): void {}
}

const user: User = {
  id: "user-id",
  nickname: "Test",
  schoolName: "Test School",
  bandName: "Test Band",
  tagline: "Hello",
  part: "Gt",
  avatarColor: "#123abc",
  avatarId: "boy_guitar",
  fiscalYear: 2026,
  role: "member"
};

function dependencies(overrides: Partial<RoomStateHandlerDependencies> = {}): RoomStateHandlerDependencies {
  return {
    environment: {},
    validateSession: async () => user,
    getProfiles: async () => [user],
    getReports: async () => [],
    getMutedProfiles: async () => [],
    getTopics: async () => [],
    getBoards: async () => [],
    getPollVotes: async () => [],
    isRoomOpen: async () => true,
    ...overrides
  };
}

test("room state requires a valid bearer session", async () => {
  const response = new MockResponse();
  let validationCalls = 0;
  await roomStateHandler({ method: "GET", headers: {} }, response, dependencies({
    validateSession: async () => {
      validationCalls++;
      return null;
    }
  }));
  assert.equal(response.statusCode, 401);
  assert.equal(validationCalls, 0);
});

test("room state returns after login and applies the user's room-open state", async () => {
  const response = new MockResponse();
  const headers = { authorization: "Bearer session-token" };
  await roomStateHandler({ method: "GET", headers }, response, dependencies({
    isRoomOpen: async (schoolName) => schoolName === user.schoolName
  }));

  assert.equal(response.statusCode, 200);
  const state = response.body as { currentUser: User; open: boolean; tables: unknown[] };
  assert.deepEqual(state.currentUser, user);
  assert.equal(state.open, true);
  assert.equal(state.tables.length, 3);
});