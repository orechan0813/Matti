// server/admin-room-override.ts
import { timingSafeEqual } from "node:crypto";

// server/supabase.ts
import { createClient } from "@supabase/supabase-js";
var adminClient;
function getSupabaseAdmin() {
  if (adminClient) return adminClient;
  const url = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured on the server.");
  }
  adminClient = createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false }
  });
  return adminClient;
}
function throwIfError(error, operation) {
  if (error) throw new Error(`Supabase ${operation} failed: ${error.message}`);
}
async function findSchoolNameByRegistrationId(registrationId) {
  const { data, error } = await getSupabaseAdmin().from("matti_school_registrations").select("school_name").eq("id", registrationId).maybeSingle();
  throwIfError(error, "room override school lookup");
  return data?.school_name || null;
}
var ROOM_PATROL_INTERVAL_MS = 15 * 6e4;
async function upsertRoomOverride(input) {
  const targetKey = input.target === "all" ? "all" : `school:${input.target}`;
  const { error } = await getSupabaseAdmin().from("matti_room_overrides").upsert({
    target_key: targetKey,
    action: input.action,
    expires_at: input.expiresAt,
    updated_at: (/* @__PURE__ */ new Date()).toISOString()
  }, { onConflict: "target_key" });
  throwIfError(error, "room override update");
}

// server/admin-room-override.ts
var MAX_ROOM_OVERRIDE_MINUTES = 24 * 60;
var defaultDependencies = {
  environment: process.env,
  now: () => /* @__PURE__ */ new Date(),
  findSchoolNameByRegistrationId,
  upsertRoomOverride,
  onUpdated: () => {
  }
};
function getHeader(request, name) {
  const value = Object.entries(request.headers).find(([key]) => key.toLowerCase() === name)?.[1];
  return Array.isArray(value) ? value[0] : value;
}
function parseBody(body) {
  let parsed = body;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  return parsed;
}
function matchesSecret(provided, expected) {
  if (!provided || !expected) return false;
  const providedBytes = Buffer.from(provided, "utf8");
  const expectedBytes = Buffer.from(expected, "utf8");
  return providedBytes.length === expectedBytes.length && timingSafeEqual(providedBytes, expectedBytes);
}
async function adminRoomOverrideHandler(request, response, overrides = {}) {
  const dependencies = { ...defaultDependencies, ...overrides };
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    response.status(405).json({ error: "POST\u3067\u9001\u4FE1\u3057\u3066\u304F\u3060\u3055\u3044\u3002" });
    return;
  }
  if (!matchesSecret(getHeader(request, "x-admin-override-key"), dependencies.environment.ADMIN_OVERRIDE_KEY)) {
    response.status(403).json({ error: "\u3053\u306E\u64CD\u4F5C\u306F\u8A31\u53EF\u3055\u308C\u3066\u3044\u307E\u305B\u3093\u3002" });
    return;
  }
  const body = parseBody(request.body);
  if (!body) {
    response.status(400).json({ error: "\u30EA\u30AF\u30A8\u30B9\u30C8\u5185\u5BB9\u3092\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044\u3002" });
    return;
  }
  const target = body.target;
  const action = body.action;
  const durationMinutes = body.durationMinutes === void 0 ? 60 : body.durationMinutes;
  if (typeof target !== "string" || !target.trim() || target.length > 100 || /[\u0000-\u001f\u007f]/u.test(target) || action !== "open" && action !== "close" || !Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > MAX_ROOM_OVERRIDE_MINUTES) {
    response.status(400).json({ error: `\u5BFE\u8C61\u30FB\u64CD\u4F5C\u30FB\u6709\u52B9\u6642\u9593\u3092\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044\uFF081\u301C${MAX_ROOM_OVERRIDE_MINUTES}\u5206\uFF09\u3002` });
    return;
  }
  try {
    let resolvedTarget = target.trim();
    if (resolvedTarget !== "all" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(resolvedTarget)) {
      const schoolName = await dependencies.findSchoolNameByRegistrationId(resolvedTarget);
      if (!schoolName) {
        response.status(404).json({ error: "\u5BFE\u8C61\u306E\u5B66\u6821\u304C\u898B\u3064\u304B\u308A\u307E\u305B\u3093\u3002" });
        return;
      }
      resolvedTarget = schoolName;
    }
    const expiresAt = new Date(dependencies.now().getTime() + durationMinutes * 6e4).toISOString();
    await dependencies.upsertRoomOverride({
      target: resolvedTarget,
      action,
      expiresAt
    });
    dependencies.onUpdated();
    response.status(200).json({ ok: true, target: resolvedTarget, action, expiresAt });
  } catch (error) {
    console.error("Room override update failed", error);
    response.status(503).json({ error: "\u81E8\u6642\u958B\u9589\u72B6\u614B\u3092\u4FDD\u5B58\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F\u3002" });
  }
}
var admin_room_override_default = adminRoomOverrideHandler;
export {
  MAX_ROOM_OVERRIDE_MINUTES,
  adminRoomOverrideHandler,
  admin_room_override_default as default
};
