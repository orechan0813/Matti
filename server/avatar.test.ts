import assert from "node:assert/strict";
import test from "node:test";
import { getAvatarIdForProfile, isAvatarId } from "../src/avatar.ts";

test("avatar assignment uses guitar sprites only for guitar and bass parts", () => {
  assert.equal(getAvatarIdForProfile("Gt", "male"), "boy_guitar");
  assert.equal(getAvatarIdForProfile("Ba", "female"), "girl_guitar");
  assert.equal(getAvatarIdForProfile("Dr", "male"), "boy_plain");
  assert.equal(getAvatarIdForProfile("Other", "female"), "girl_plain");
});

test("avatar IDs are validated against the shipped sprite sheets", () => {
  assert.equal(isAvatarId("girl_guitar"), true);
  assert.equal(isAvatarId("boy_unknown"), false);
});
