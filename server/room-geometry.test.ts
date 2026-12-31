import assert from "node:assert/strict";
import test from "node:test";
import { canOccupyRoomPosition, canvasToRoom, moveRoomPosition, roomToCanvas } from "../src/room-geometry.ts";

test("room movement cannot pass through tables, fixed furniture, or wall bounds", () => {
  assert.equal(canOccupyRoomPosition({ x: 27, y: 34 }), false);
  assert.equal(canOccupyRoomPosition({ x: 15, y: 19 }), false);
  assert.equal(canOccupyRoomPosition({ x: 2, y: 50 }), false);

  const stopped = moveRoomPosition({ x: 17, y: 34 }, { x: 10, y: 0 });
  assert.ok(stopped.x < 20);
  assert.equal(stopped.y, 34);
});

test("floor projection round-trips table and avatar logical positions", () => {
  for (const point of [{ x: 27, y: 34 }, { x: 47, y: 70 }, { x: 83, y: 16 }]) {
    const projected = roomToCanvas(point, 1000, 620);
    const restored = canvasToRoom(projected, 1000, 620);
    assert.ok(Math.abs(restored.x - point.x) < 0.01);
    assert.ok(Math.abs(restored.y - point.y) < 0.01);
  }
});

test("vertical movement keeps the projected x coordinate unchanged", () => {
  assert.equal(roomToCanvas({ x: 48, y: 20 }, 1000, 620).x, roomToCanvas({ x: 48, y: 80 }, 1000, 620).x);
});