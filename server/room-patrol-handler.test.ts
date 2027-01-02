import assert from "node:assert/strict";
import test from "node:test";
import { roomPatrolHandler } from "./room-patrol-handler.ts";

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

test("room patrol endpoint requires a configured cron secret and matching bearer token", async () => {
  let runs = 0;
  const run = async () => {
    runs++;
    return { sent: 1, skipped: "" };
  };
  const missingSecret = new MockResponse();
  await roomPatrolHandler({ method: "GET", headers: {} }, missingSecret, {
    environment: {},
    run
  });
  const invalidSecret = new MockResponse();
  await roomPatrolHandler({ method: "GET", headers: { authorization: "Bearer wrong" } }, invalidSecret, {
    environment: { CRON_SECRET: "secret" },
    run
  });

  assert.equal(missingSecret.statusCode, 503);
  assert.equal(invalidSecret.statusCode, 401);
  assert.equal(runs, 0);

  const missingWebhook = new MockResponse();
  await roomPatrolHandler({ method: "GET", headers: { authorization: "Bearer secret" } }, missingWebhook, {
    environment: { CRON_SECRET: "secret" },
    run
  });
  assert.equal(missingWebhook.statusCode, 503);
  assert.equal(runs, 0);
});

test("room patrol endpoint runs only for an authorized GET request", async () => {
  let runs = 0;
  const response = new MockResponse();
  await roomPatrolHandler({ method: "GET", headers: { authorization: "Bearer secret" } }, response, {
    environment: {
      CRON_SECRET: "secret",
      DISCORD_WEBHOOK_URL: "https://discord.com/api/webhooks/123456789012345678/secret"
    },
    run: async () => {
      runs++;
      return { sent: 1, skipped: "" };
    }
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body, { sent: 1, skipped: "" });
  assert.equal(runs, 1);
});
