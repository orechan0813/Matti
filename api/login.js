// server/login-handler.ts
import { randomUUID as randomUUID3 } from "node:crypto";

// server/store.ts
import { createHash, randomUUID } from "node:crypto";
var alwaysOpen = process.env.ALWAYS_OPEN === "true";
function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

// server/supabase.ts
import { createHash as createHash2, randomInt, randomUUID as randomUUID2, scryptSync, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

// src/avatar.ts
var avatarIds = [
  "boy_guitar",
  "girl_guitar",
  "boy_plain",
  "girl_plain"
];
function isAvatarId(value) {
  return typeof value === "string" && avatarIds.some((avatarId) => avatarId === value);
}

// server/supabase.ts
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
function verifyPassphrase(passphrase, storedHash) {
  const [scheme, cost, blockSize, parallelism, salt, expectedHex] = storedHash.split("$");
  if (scheme !== "scrypt" || cost !== "16384" || blockSize !== "8" || parallelism !== "1" || !/^[0-9a-f]{32}$/iu.test(salt || "") || !/^[0-9a-f]{128}$/iu.test(expectedHex || "")) return false;
  const expected = Buffer.from(expectedHex, "hex");
  const actual = scryptSync(passphrase, salt, expected.length, { N: 16384, r: 8, p: 1 });
  return timingSafeEqual(actual, expected);
}
function toUser(profile) {
  const role = profile.role === "admin" ? "admin" : profile.role === "sub_mod" ? "moderator" : "member";
  const avatarColor = profile.avatar && /^#[0-9a-f]{6}$/iu.test(profile.avatar) ? profile.avatar : "#83b8e3";
  return {
    id: profile.user_id,
    nickname: profile.nickname,
    schoolName: profile.school_name,
    bandName: profile.favorite_band || "",
    tagline: profile.bio || "",
    part: profile.part,
    avatarColor,
    avatarId: isAvatarId(profile.avatar_sprite) ? profile.avatar_sprite : profile.part === "Gt" || profile.part === "Ba" ? "boy_guitar" : "boy_plain",
    fiscalYear: profile.fiscal_year,
    role,
    activityArea: profile.activity_area || "",
    officialInstagram: profile.official_instagram_url || "",
    officialX: profile.official_x_url || "",
    officialYouTube: profile.official_youtube_url || ""
  };
}
function throwIfError(error, operation) {
  if (error) throw new Error(`Supabase ${operation} failed: ${error.message}`);
}
async function getSchoolPassphraseHash(registrationId) {
  const { data, error } = await getSupabaseAdmin().from("matti_school_settings").select("passphrase_hash").eq("registration_id", registrationId).maybeSingle();
  throwIfError(error, "school passphrase lookup");
  return data?.passphrase_hash || null;
}
async function loginWithPassphrase(input) {
  const supabase = getSupabaseAdmin();
  const { data: profiles, error: profileError } = await supabase.from("matti_profiles").select("user_id,nickname,avatar,avatar_sprite,school_name,part,favorite_band,bio,role,fiscal_year,muted_until,invite_code_id").eq("school_name", input.schoolName).eq("nickname", input.nickname).limit(2);
  throwIfError(profileError, "login profile lookup");
  if (!profiles || profiles.length !== 1) return null;
  const profile = profiles[0];
  if (!profile.invite_code_id) return null;
  const { data: invitation, error: invitationError } = await supabase.from("matti_invite_codes").select("passphrase_hash,school_registration_id").eq("id", profile.invite_code_id).maybeSingle();
  throwIfError(invitationError, "login invitation lookup");
  if (!invitation) return null;
  const passphraseHash = invitation.school_registration_id ? await getSchoolPassphraseHash(invitation.school_registration_id) : invitation.passphrase_hash;
  if (!passphraseHash || !verifyPassphrase(input.passphrase, passphraseHash)) return null;
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1e3).toISOString();
  const { error: sessionError } = await supabase.from("matti_sessions").insert({
    token_hash: input.tokenHash,
    user_id: profile.user_id,
    invite_code_id: profile.invite_code_id,
    expires_at: expiresAt
  });
  throwIfError(sessionError, "login session creation");
  return { user: toUser(profile), expiresAt };
}
var ROOM_PATROL_INTERVAL_MS = 15 * 6e4;

// server/login-handler.ts
var defaultDependencies = {
  hash,
  loginWithPassphrase,
  createToken: () => randomUUID3() + randomUUID3(),
  onLoggedIn: () => {
  }
};
function parseRequestBody(body) {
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
async function loginHandler(req, res, overrides = {}) {
  const dependencies = { ...defaultDependencies, ...overrides };
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "POST\u3067\u9001\u4FE1\u3057\u3066\u304F\u3060\u3055\u3044\u3002" });
    return;
  }
  const body = parseRequestBody(req.body);
  const { schoolName, nickname, passphrase } = body || {};
  if (typeof schoolName !== "string" || typeof nickname !== "string" || typeof passphrase !== "string") {
    res.status(400).json({ error: "\u5165\u529B\u5185\u5BB9\u3092\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044\u3002" });
    return;
  }
  const cleanSchoolName = schoolName.trim();
  const cleanNickname = nickname.trim();
  if (!cleanSchoolName || cleanSchoolName.length > 100 || !/^[\p{L}\p{N}_ー-]{1,16}$/u.test(cleanNickname) || passphrase.length < 16 || passphrase.length > 256) {
    res.status(400).json({ error: "\u5165\u529B\u5185\u5BB9\u3092\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044\u3002" });
    return;
  }
  try {
    const token = dependencies.createToken();
    const session = await dependencies.loginWithPassphrase({
      schoolName: cleanSchoolName,
      nickname: cleanNickname,
      passphrase,
      tokenHash: dependencies.hash(token)
    });
    if (!session) {
      res.status(401).json({ error: "\u30CB\u30C3\u30AF\u30CD\u30FC\u30E0\u307E\u305F\u306F\u5408\u8A00\u8449\u304C\u6B63\u3057\u304F\u3042\u308A\u307E\u305B\u3093\u3002" });
      return;
    }
    dependencies.onLoggedIn(session.user);
    res.json({ token, user: session.user });
  } catch (error) {
    console.error("Login failed", error);
    res.status(503).json({ error: "\u30ED\u30B0\u30A4\u30F3\u3092\u5B8C\u4E86\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F\u3002\u6642\u9593\u3092\u304A\u3044\u3066\u518D\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002" });
  }
}
var login_handler_default = loginHandler;
export {
  login_handler_default as default,
  loginHandler
};
