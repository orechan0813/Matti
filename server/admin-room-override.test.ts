import assert from "node:assert/strict";
import test from "node:test";
import { adminRoomOverrideHandler } from "./admin-room-override.ts";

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

const environment = { ADMIN_OVERRIDE_KEY: "owner-secret-for-tests" } as NodeJS.ProcessEnv;

test("admin room override rejects an incorrect or unconfigured secret", async () => {
  let writeCount = 0;
  const dependencies = {
    environment,
    upsertRoomOverride: async () => { writeCount++; }
  };
  for (const [headers, configured] of [
    [{ "x-admin-override-key": "wrong-secret" }, environment],
    [{ "x-admin-override-key": environment.ADMIN_OVERRIDE_KEY }, {}]
  ] as const) {
    const response = new MockResponse();
    await adminRoomOverrideHandler({ method: "POST", headers, body: { target: "all", action: "open" } }, response, {
      ...dependencies,
      environment: configured
    });
    assert.equal(response.statusCode, 403);
  }
  assert.equal(writeCount, 0);
});

test("admin room override accepts an authenticated school UUID and defaults to 60 minutes", async () => {
  const response = new MockResponse();
  let saved: { target: string; action: "open" | "close"; expiresAt: string } | undefined;
  await adminRoomOverrideHandler({
    method: "POST",
    headers: { "x-admin-override-key": environment.ADMIN_OVERRIDE_KEY },
    body: { target: "12345678-1234-4234-8234-123456789012", action: "open" }
  }, response, {
    environment,
    now: () => new Date("2026-12-30T12:00:00.000Z"),
    findSchoolNameByRegistrationId: async () => "桜高校",
    upsertRoomOverride: async (input) => { saved = input; }
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(saved, {
    target: "桜高校",
    action: "open",
    expiresAt: "2026-12-30T13:00:00.000Z"
  });
});

test("admin room override rejects durations above the configured maximum", async () => {
  let writeCount = 0;
  const response = new MockResponse();
  await adminRoomOverrideHandler({
    method: "POST",
    headers: { "x-admin-override-key": environment.ADMIN_OVERRIDE_KEY },
    body: { target: "all", action: "open", durationMinutes: 1441 }
  }, response, {
    environment,
    upsertRoomOverride: async () => { writeCount++; }
  });

  assert.equal(response.statusCode, 400);
  assert.equal(writeCount, 0);
});