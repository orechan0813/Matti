import assert from "node:assert/strict";
import test from "node:test";
import { getScheduledRoomOpeningStart, isRoomOpenFor, type RoomOverride } from "./room-hours.ts";

test("scheduled opening starts at 20:30 Tokyo time on Wednesdays and Saturdays", () => {
  assert.equal(getScheduledRoomOpeningStart(new Date("2027-01-06T11:30:00.000Z"))?.toISOString(), "2027-01-06T11:30:00.000Z");
  assert.equal(getScheduledRoomOpeningStart(new Date("2027-01-06T12:30:00.000Z")), null);
  assert.equal(getScheduledRoomOpeningStart(new Date("2027-01-07T11:30:00.000Z")), null);
  assert.equal(getScheduledRoomOpeningStart(new Date("2027-01-06T11:30:00.000Z"), true)?.toISOString(), "2027-01-05T15:00:00.000Z");
});

test("a school override opens only that school", async () => {
  const overrides = new Map<string, RoomOverride>([
    ["school:桜高校", { action: "open", expiresAt: "2027-01-01T00:00:00.000Z" }]
  ]);
  const lookup = async (target: string) => overrides.get(target) || null;
  const now = new Date("2026-12-30T12:00:00.000Z");

  assert.equal(await isRoomOpenFor("桜高校", lookup, () => false, now), true);
  assert.equal(await isRoomOpenFor("松高校", lookup, () => false, now), false);

  overrides.set("all", { action: "close", expiresAt: "2027-01-01T00:00:00.000Z" });
  assert.equal(await isRoomOpenFor("松高校", lookup, () => true, now), false);
});

test("expired overrides fall back to normal room hours automatically", async () => {
  const override = { action: "open", expiresAt: "2026-12-30T11:59:59.999Z" } as const;
  const lookup = async () => override;
  const now = new Date("2026-12-30T12:00:00.000Z");

  assert.equal(await isRoomOpenFor("桜高校", lookup, () => false, now), false);
  assert.equal(await isRoomOpenFor("桜高校", lookup, () => true, now), true);
});