import assert from "node:assert/strict";
import test from "node:test";
import {
  canOccupyRoomPosition,
  canvasToRoom,
  getTableExitPosition,
  getTableSeatPosition,
  isNearTableSeat,
  moveRoomPosition,
  roomToCanvas,
  TABLE_STOOL_OFFSETS
} from "../src/room-geometry.ts";

test("room movement cannot pass through tables, fixed furniture, or wall bounds", () => {
  assert.equal(canOccupyRoomPosition({ x: 35, y: 38 }), false);
  assert.equal(canOccupyRoomPosition({ x: 15, y: 19 }), false);
  assert.equal(canOccupyRoomPosition({ x: 2, y: 50 }), false);

  const stopped = moveRoomPosition({ x: 22, y: 38 }, { x: 10, y: 0 });
  assert.ok(stopped.x < 25);
  assert.equal(stopped.y, 38);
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

test("table collision shapes cover the table and all six stools while seats remain approachable", () => {
  const table = { x: 27, y: 34 };
  assert.equal(canOccupyRoomPosition(table, [table]), false);
  for (const offset of TABLE_STOOL_OFFSETS) {
    const stool = { x: table.x + offset.x, y: table.y + offset.y };
    assert.equal(canOccupyRoomPosition(stool, [table]), false);
  }
  assert.equal(isNearTableSeat({ x: 17, y: 42 }, table), true);
  assert.equal(isNearTableSeat({ x: 4, y: 50 }, table), false);
});

test("diagonal movement slides along a table edge and can leave an occupied stool", () => {
  const table = { x: 27, y: 34 };
  const slid = moveRoomPosition({ x: 16, y: 34 }, { x: 10, y: 10 }, [table]);
  assert.ok(slid.x < 20);
  assert.ok(slid.y > 39.5);

  const leftSeat = { x: 19, y: 43 };
  assert.ok(moveRoomPosition(leftSeat, { x: -2, y: 0 }, [table]).x < leftSeat.x);
});

test("standing up moves away from each stool to a collision-free point", () => {
  const table = { x: 27, y: 34 };
  for (const offset of TABLE_STOOL_OFFSETS) {
    const seat = { x: table.x + offset.x, y: table.y + offset.y };
    const chosenSeat = getTableSeatPosition(seat, table);
    const exit = getTableExitPosition(chosenSeat, table, [table]);
    assert.deepEqual(chosenSeat, seat);
    assert.equal(canOccupyRoomPosition(exit, [table]), true);
    assert.ok(Math.hypot((exit.x - seat.x) * 1.1, exit.y - seat.y) > 2.5);
    if (seat.y < table.y) assert.ok(exit.y < seat.y);
    if (seat.y > table.y) assert.ok(exit.y > seat.y);
    if (seat.y === table.y && seat.x < table.x) assert.ok(exit.x < seat.x);
    if (seat.y === table.y && seat.x > table.x) assert.ok(exit.x > seat.x);
  }
});