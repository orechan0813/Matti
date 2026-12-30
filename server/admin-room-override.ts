import { timingSafeEqual } from "node:crypto";
import { findSchoolNameByRegistrationId, upsertRoomOverride } from "./supabase.ts";

interface OverrideRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface OverrideResponse {
  setHeader(name: string, value: string): void;
  status(code: number): OverrideResponse;
  json(body: unknown): void;
  end(): void;
}

export const MAX_ROOM_OVERRIDE_MINUTES = 24 * 60;

export interface AdminRoomOverrideDependencies {
  environment: NodeJS.ProcessEnv;
  now: () => Date;
  findSchoolNameByRegistrationId: typeof findSchoolNameByRegistrationId;
  upsertRoomOverride: typeof upsertRoomOverride;
  onUpdated: () => void;
}

const defaultDependencies: AdminRoomOverrideDependencies = {
  environment: process.env,
  now: () => new Date(),
  findSchoolNameByRegistrationId,
  upsertRoomOverride,
  onUpdated: () => {}
};

function getHeader(request: OverrideRequest, name: string): string | undefined {
  const value = Object.entries(request.headers).find(([key]) => key.toLowerCase() === name)?.[1];
  return Array.isArray(value) ? value[0] : value;
}

function parseBody(body: unknown): Record<string, unknown> | null {
  let parsed = body;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  return parsed as Record<string, unknown>;
}

function matchesSecret(provided: string | undefined, expected: string | undefined): boolean {
  if (!provided || !expected) return false;
  const providedBytes = Buffer.from(provided, "utf8");
  const expectedBytes = Buffer.from(expected, "utf8");
  return providedBytes.length === expectedBytes.length && timingSafeEqual(providedBytes, expectedBytes);
}

export async function adminRoomOverrideHandler(
  request: OverrideRequest,
  response: OverrideResponse,
  overrides: Partial<AdminRoomOverrideDependencies> = {}
): Promise<void> {
  const dependencies = { ...defaultDependencies, ...overrides };
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    response.status(405).json({ error: "POSTで送信してください。" });
    return;
  }
  if (!matchesSecret(getHeader(request, "x-admin-override-key"), dependencies.environment.ADMIN_OVERRIDE_KEY)) {
    response.status(403).json({ error: "この操作は許可されていません。" });
    return;
  }

  const body = parseBody(request.body);
  if (!body) {
    response.status(400).json({ error: "リクエスト内容を確認してください。" });
    return;
  }
  const target = body.target;
  const action = body.action;
  const durationMinutes = body.durationMinutes === undefined ? 60 : body.durationMinutes;
  if (typeof target !== "string" || !target.trim() || target.length > 100
    || /[\u0000-\u001f\u007f]/u.test(target)
    || (action !== "open" && action !== "close")
    || !Number.isInteger(durationMinutes) || (durationMinutes as number) < 1
    || (durationMinutes as number) > MAX_ROOM_OVERRIDE_MINUTES) {
    response.status(400).json({ error: `対象・操作・有効時間を確認してください（1〜${MAX_ROOM_OVERRIDE_MINUTES}分）。` });
    return;
  }

  try {
    let resolvedTarget = target.trim();
    if (resolvedTarget !== "all" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(resolvedTarget)) {
      const schoolName = await dependencies.findSchoolNameByRegistrationId(resolvedTarget);
      if (!schoolName) {
        response.status(404).json({ error: "対象の学校が見つかりません。" });
        return;
      }
      resolvedTarget = schoolName;
    }
    const expiresAt = new Date(dependencies.now().getTime() + (durationMinutes as number) * 60_000).toISOString();
    await dependencies.upsertRoomOverride({
      target: resolvedTarget,
      action,
      expiresAt
    });
    dependencies.onUpdated();
    response.status(200).json({ ok: true, target: resolvedTarget, action, expiresAt });
  } catch (error) {
    console.error("Room override update failed", error);
    response.status(503).json({ error: "臨時開閉状態を保存できませんでした。" });
  }
}

export default adminRoomOverrideHandler;