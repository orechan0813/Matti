import assert from "node:assert/strict";
import test from "node:test";
import { communityHandler, normalizeInstagram, validOfficialUrl } from "./community-api.ts";

class MockResponse {
  statusCode = 200;
  body: unknown;

  setHeader(): void {}
  status(code: number): this {
    this.statusCode = code;
    return this;
  }
  json(body: unknown): void {
    this.body = body;
  }
}

test("official Instagram IDs are converted to HTTPS profile links", () => {
  assert.equal(normalizeInstagram("@matti_band"), "https://www.instagram.com/matti_band/");
});

test("official social links reject insecure and unrelated hosts", () => {
  assert.equal(normalizeInstagram("http://instagram.com/matti_band"), null);
  assert.equal(normalizeInstagram("https://instagram.com.example.org/matti_band"), null);
  assert.equal(validOfficialUrl("https://x.com/matti_band", ["x.com"]), "https://x.com/matti_band");
  assert.equal(validOfficialUrl("https://example.org/matti_band", ["x.com"]), null);
});

test("community API dispatches a route and rejects unknown routes", async () => {
  const authorizedResponse = new MockResponse();
  await communityHandler({
    method: "GET",
    headers: {},
    url: "/api/community?route=chat&tableId=table-1"
  }, authorizedResponse);
  assert.equal(authorizedResponse.statusCode, 401);

  const unknownResponse = new MockResponse();
  await communityHandler({
    method: "GET",
    headers: {},
    url: "/api/community?route=unknown"
  }, unknownResponse);
  assert.equal(unknownResponse.statusCode, 404);
});
