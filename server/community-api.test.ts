import assert from "node:assert/strict";
import test from "node:test";
import { normalizeInstagram, validOfficialUrl } from "./community-api.ts";

test("official Instagram IDs are converted to HTTPS profile links", () => {
  assert.equal(normalizeInstagram("@matti_band"), "https://www.instagram.com/matti_band/");
});

test("official social links reject insecure and unrelated hosts", () => {
  assert.equal(normalizeInstagram("http://instagram.com/matti_band"), null);
  assert.equal(normalizeInstagram("https://instagram.com.example.org/matti_band"), null);
  assert.equal(validOfficialUrl("https://x.com/matti_band", ["x.com"]), "https://x.com/matti_band");
  assert.equal(validOfficialUrl("https://example.org/matti_band", ["x.com"]), null);
});
