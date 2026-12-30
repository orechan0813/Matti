export interface RoomPoint {
  x: number;
  y: number;
}

export const DEFAULT_ROOM_TABLES: RoomPoint[] = [
  { x: 27, y: 34 },
  { x: 67, y: 35 },
  { x: 47, y: 70 }
];

const FIXED_FURNITURE: Array<RoomPoint & { radiusX: number; radiusY: number }> = [
  { x: 15, y: 19, radiusX: 6, radiusY: 7 },
  { x: 13, y: 78, radiusX: 6, radiusY: 6 },
  { x: 87, y: 76, radiusX: 6, radiusY: 7 }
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

export function canOccupyRoomPosition(
  point: RoomPoint,
  roomTables: RoomPoint[] = DEFAULT_ROOM_TABLES
): boolean {
  if (point.x < 4 || point.x > 96 || point.y < 10 || point.y > 94) return false;
  if (FIXED_FURNITURE.some((item) => collidesWithEllipse(point, item, item.radiusX, item.radiusY))) return false;
  return !roomTables.some((table) => collidesWithEllipse(point, table, 13, 9.5));
}

export function moveRoomPosition(
  previous: RoomPoint,
  delta: RoomPoint,
  roomTables: RoomPoint[] = DEFAULT_ROOM_TABLES
): RoomPoint {
  const candidate = {
    x: Math.max(4, Math.min(96, previous.x + delta.x)),
    y: Math.max(10, Math.min(94, previous.y + delta.y))
  };
  if (canOccupyRoomPosition(candidate, roomTables)) return candidate;

  const horizontal = { x: candidate.x, y: previous.y };
  const vertical = { x: previous.x, y: candidate.y };
  const horizontalOpen = canOccupyRoomPosition(horizontal, roomTables);
  const verticalOpen = canOccupyRoomPosition(vertical, roomTables);
  if (horizontalOpen && verticalOpen) {
    return Math.abs(delta.x) >= Math.abs(delta.y) ? horizontal : vertical;
  }
  if (horizontalOpen) return horizontal;
  if (verticalOpen) return vertical;
  return previous;
}

export function roomToCanvas(point: RoomPoint, width: number, height: number): RoomPoint {
  const depth = point.y / 100;
  const xScale = 6.8 + depth * 2.6;
  return {
    x: width / 2 + (point.x - 50) * xScale * width / 1000,
    y: (198 + depth * 394) * height / 620
  };
}

export function canvasToRoom(point: RoomPoint, width: number, height: number): RoomPoint {
  const canvasX = point.x * 1000 / width;
  const canvasY = point.y * 620 / height;
  const y = Math.max(0, Math.min(100, (canvasY - 198) / 3.94));
  const xScale = 6.8 + (y / 100) * 2.6;
  return {
    x: Math.max(0, Math.min(100, 50 + (canvasX - 500) / xScale)),
    y
  };
}