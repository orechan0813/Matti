import type { Role } from "../src/types.ts";

export interface Location {
  x: number;
  y: number;
}

export function isNearPoint(position: Location, target: Location): boolean {
  return Math.hypot((target.x - position.x) * 1.1, target.y - position.y) < 16;
}

export function roomActionDenial(input: {
  open: boolean;
  muted: boolean;
  position?: Location;
  target?: Location;
  targetName?: string;
}): string | null {
  if (!input.open) return "お店は閉店中です。";
  if (input.muted) return "現在ミュート中のため、この操作はできません。";
  if (!input.position || (input.target && !isNearPoint(input.position, input.target))) {
    return `${input.targetName || "目的の場所"}の近くまで移動してから操作してください。`;
  }
  return null;
}

export function canMuteTarget(actor: { id: string; role: Role }, target: { id: string; role: Role }): boolean {
  return (actor.role === "moderator" || actor.role === "admin")
    && actor.id !== target.id
    && target.role !== "admin";
}
