import assert from "node:assert/strict";
import test from "node:test";
import { createPassphraseHash, generateInviteCode, hashInviteCode, verifyPassphrase } from "./supabase.ts";

test("generated invite codes are readable and exclude ambiguous characters", () => {
  const code = generateInviteCode();
  assert.equal(code.length, 24);
  assert.match(code, /^[ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789]+$/u);
  assert.doesNotMatch(code, /[01IOil]/u);
});

test("invite codes are stored as SHA-256 digests, never as plaintext", () => {
  const code = "secure-test-invite-code-123456";
  const digest = hashInviteCode(code);
  assert.notEqual(digest, code);
  assert.match(digest, /^[0-9a-f]{64}$/u);
});

test("passphrase verification uses the stored scrypt parameters and rejects mismatches", () => {
  const passphrase = "test-passphrase-long-enough";
  const storedHash = createPassphraseHash(passphrase);
  assert.notEqual(storedHash, passphrase);
  assert.equal(verifyPassphrase(passphrase, storedHash), true);
  assert.equal(verifyPassphrase("wrong-passphrase", storedHash), false);
  assert.equal(verifyPassphrase(passphrase, "plaintext"), false);
});
