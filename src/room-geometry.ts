export interface RoomPoint {
  x: number;
  y: number;
}

export const DEFAULT_ROOM_TABLES: RoomPoint[] = [
  { x: 35, y: 38 },
  { x: 67, y: 35 },
  { x: 47, y: 70 }
];

type CollisionShape = RoomPoint & { radiusX: number; radiusY: number };
const TABLE_RADIUS = { radiusX: 7.5, radiusY: 11.5 };
export const TABLE_STOOL_OFFSETS: readonly RoomPoint[] = [
  { x: -8, y: 0 }, { x: 8, y: 0 }, { x: -7, y: 9 },
  { x: 7, y: 9 }, { x: -7, y: -9 }, { x: 7, y: -9 }
];
const FIXED_FURNITURE: CollisionShape[] = [
  { x: 15, y: 19, radiusX: 10, radiusY: 7 },
  { x: 13, y: 78, radiusX: 3.2, radiusY: 2.7 },
  { x: 17.2, y: 78.5, radiusX: 2.6, radiusY: 2.1 },
  { x: 87, y: 76, radiusX: 4.1, radiusY: 2.6 }
];

function collidesWithEllipse(
  point: RoomPoint,
  center: RoomPoint,
  radiusX: number,
  radiusY: number
): boolean {
  const dx = (point.x - center.x) / radiusX;
  const dy = (point.y - center.y) / radiusY;
  return dx * dx + dy * dy < 1;
}

function tableCollisionShapes(roomTables: RoomPoint[]): CollisionShape[] {
  return roomTables.flatMap((table) => [
    { ...table, ...TABLE_RADIUS },
    ...TABLE_STOOL_OFFSETS.map((offset) => ({
      x: table.x + offset.x,
      y: table.y + offset.y,
      radiusX: 2.5,
      radiusY: 4.7
    }))
  ]);
}

function isWithinRoom(point: RoomPoint): boolean {
  return point.x >= 4 && point.x <= 96 && point.y >= 10 && point.y <= 94;
}

function collidingShapes(point: RoomPoint, roomTables: RoomPoint[]): CollisionShape[] {
  return [...FIXED_FURNITURE, ...tableCollisionShapes(roomTables)]
    .filter((shape) => collidesWithEllipse(point, shape, shape.radiusX, shape.radiusY));
}

export function canOccupyRoomPosition(
  point: RoomPoint,
  roomTables: RoomPoint[] = DEFAULT_ROOM_TABLES
): boolean {
  return isWithinRoom(point) && collidingShapes(point, roomTables).length === 0;
}

export function isNearTableSeat(point: RoomPoint, table: RoomPoint): boolean {
  return Math.hypot((point.x - table.x) * 1.1, point.y - table.y) < 16;
}

export function getTableSeatPosition(point: RoomPoint, table: RoomPoint): RoomPoint {
  return TABLE_STOOL_OFFSETS
    .map((offset) => ({ x: table.x + offset.x, y: table.y + offset.y }))
    .reduce((nearest, seat) =>
      Math.hypot((seat.x - point.x) * 1.1, seat.y - point.y)
        < Math.hypot((nearest.x - point.x) * 1.1, nearest.y - point.y)
        ? seat
        : nearest
    );
}

export function getTableExitPosition(
  seat: RoomPoint,
  table: RoomPoint,
  roomTables: RoomPoint[] = DEFAULT_ROOM_TABLES
): RoomPoint {
  const dx = seat.x - table.x;
  const dy = seat.y - table.y;
  const outwardAxis = dy === 0 ? "x" : "y";
  const outwardSign = Math.sign(dy || dx);
  if (!outwardSign) throw new Error("Cannot determine an exit direction from the table center.");

  let nearestExit: RoomPoint | null = null;
  let nearestDistance = Infinity;
  for (let offsetX = -12; offsetX <= 12; offsetX += .5) {
    for (let offsetY = -12; offsetY <= 12; offsetY += .5) {
      const outwardOffset = outwardAxis === "x" ? offsetX : offsetY;
      if (outwardOffset * outwardSign <= 0) continue;
      const distance = Math.hypot(offsetX * 1.1, offsetY);
      if (distance >= nearestDistance) continue;
      const candidate = { x: seat.x + offsetX, y: seat.y + offsetY };
      if (canOccupyRoomPosition(candidate, roomTables)) {
        nearestExit = candidate;
        nearestDistance = distance;
      }
    }
  }
  if (nearestExit) return nearestExit;
  throw new Error(`Could not find a clear exit from table at (${table.x}, ${table.y}).`);
}

function mayEscapeCurrentShape(point: RoomPoint, candidate: RoomPoint, roomTables: RoomPoint[]): boolean {
  const blockers = collidingShapes(point, roomTables);
  const nextBlockers = collidingShapes(candidate, roomTables);
  const entersNewShape = nextBlockers.some((nextShape) =>
    !blockers.some((shape) => shape.x === nextShape.x && shape.y === nextShape.y
      && shape.radiusX === nextShape.radiusX && shape.radiusY === nextShape.radiusY)
  );
  return blockers.length > 0 && !entersNewShape && blockers.every((shape) => {
    const oldDistance = ((point.x - shape.x) / shape.radiusX) ** 2 + ((point.y - shape.y) / shape.radiusY) ** 2;
    const newDistance = ((candidate.x - shape.x) / shape.radiusX) ** 2 + ((candidate.y - shape.y) / shape.radiusY) ** 2;
    return newDistance > oldDistance;
  });
}

export function moveRoomPosition(
  previous: RoomPoint,
  delta: RoomPoint,
  roomTables: RoomPoint[] = DEFAULT_ROOM_TABLES
): RoomPoint {
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(delta.x), Math.abs(delta.y)) / .75));
  let position = previous;
  for (let step = 0; step < steps; step++) {
    const next = {
      x: Math.max(4, Math.min(96, position.x + delta.x / steps)),
      y: Math.max(10, Math.min(94, position.y + delta.y / steps))
    };
    if (canOccupyRoomPosition(next, roomTables) || mayEscapeCurrentShape(position, next, roomTables)) {
      position = next;
      continue;
    }

    const horizontal = { x: next.x, y: position.y };
    const vertical = { x: position.x, y: next.y };
    const horizontalOpen = canOccupyRoomPosition(horizontal, roomTables) ||
      mayEscapeCurrentShape(position, horizontal, roomTables);
    const verticalOpen = canOccupyRoomPosition(vertical, roomTables) ||
      mayEscapeCurrentShape(position, vertical, roomTables);
    if (horizontalOpen && verticalOpen) {
      position = Math.abs(delta.x) >= Math.abs(delta.y) ? horizontal : vertical;
    } else if (horizontalOpen) {
      position = horizontal;
    } else if (verticalOpen) {
      position = vertical;
    }
  }
  return position;
}

export function roomToCanvas(point: RoomPoint, width: number, height: number): RoomPoint {
  return {
    x: width / 2 + (point.x - 50) * .9 * width / 100,
    y: (204 + point.y * 4.16) * height / 620
  };
}

export function canvasToRoom(point: RoomPoint, width: number, height: number): RoomPoint {
  const canvasX = point.x * 1000 / width;
  const canvasY = point.y * 620 / height;
  const y = Math.max(0, Math.min(100, (canvasY - 204) / 4.16));
  return {
    x: Math.max(0, Math.min(100, 50 + (canvasX - 500) / 9)),
    y
  };
}