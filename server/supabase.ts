import { createHash, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Report, Role, User } from "../src/types.ts";

interface ProfileRow {
  user_id: string;
  nickname: string;
  avatar: string | null;
  school_name: string;
  part: string;
  favorite_band: string | null;
  bio: string | null;
  role: string;
  fiscal_year: number;
  muted_until: string | null;
  invite_code_id: string | null;
  expires_at?: string;
}

export interface InvitationRow {
  id: string;
  code: string;
  passphrase_hash: string;
  school_name: string;
  role: "member" | "sub_mod" | "admin";
  max_uses: number;
  used_count: number;
  expires_at: string;
  is_active: boolean;
}

let adminClient: SupabaseClient | undefined;

export function getSupabaseAdmin(): SupabaseClient {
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

export function hashInviteCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

export function createPassphraseHash(passphrase: string): string {
  const salt = randomUUID().replaceAll("-", "");
  const derived = scryptSync(passphrase, salt, 64, { N: 16_384, r: 8, p: 1 }).toString("hex");
  return `scrypt$16384$8$1$${salt}$${derived}`;
}

export function verifyPassphrase(passphrase: string, storedHash: string): boolean {
  const [scheme, cost, blockSize, parallelism, salt, expectedHex] = storedHash.split("$");
  if (scheme !== "scrypt" || cost !== "16384" || blockSize !== "8" || parallelism !== "1"
    || !/^[0-9a-f]{32}$/iu.test(salt || "")
    || !/^[0-9a-f]{128}$/iu.test(expectedHex || "")) return false;
  const expected = Buffer.from(expectedHex, "hex");
  const actual = scryptSync(passphrase, salt, expected.length, { N: 16_384, r: 8, p: 1 });
  return timingSafeEqual(actual, expected);
}

function toUser(profile: ProfileRow): User {
  const role: Role = profile.role === "admin"
    ? "admin"
    : profile.role === "sub_mod" ? "moderator" : "member";
  const avatarColor = profile.avatar && /^#[0-9a-f]{6}$/iu.test(profile.avatar)
    ? profile.avatar
    : "#83b8e3";
  return {
    id: profile.user_id,
    nickname: profile.nickname,
    schoolName: profile.school_name,
    bandName: profile.favorite_band || "",
    tagline: profile.bio || "",
    part: profile.part,
    avatarColor,
    fiscalYear: profile.fiscal_year,
    role
  };
}

function throwIfError(error: { message: string } | null, operation: string): void {
  if (error) throw new Error(`Supabase ${operation} failed: ${error.message}`);
}

export async function findInvitation(code: string): Promise<InvitationRow | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("matti_invite_codes")
    .select("id,code,passphrase_hash,school_name,role,max_uses,used_count,expires_at,is_active")
    .eq("code", hashInviteCode(code))
    .maybeSingle();
  throwIfError(error, "invitation lookup");
  return data as InvitationRow | null;
}

export async function joinWithInvitation(input: {
  codeHash: string;
  tokenHash: string;
  nickname: string;
  avatar: string;
  part: string;
  favoriteBand: string;
  bio: string;
}): Promise<{ user: User; expiresAt: string } | null> {
  const supabase = getSupabaseAdmin();
  const authResult = await supabase.auth.admin.createUser({
    email: `${randomUUID()}@users.matti.invalid`,
    password: randomUUID() + randomUUID(),
    email_confirm: true,
    user_metadata: { auth_provider: "invite" }
  });
  throwIfError(authResult.error, "anonymous auth user creation");
  if (!authResult.data.user) throw new Error("Supabase Auth did not return the new user.");

  try {
    const { data, error } = await supabase.rpc("matti_join_with_invite", {
      p_code_hash: input.codeHash,
      p_user_id: authResult.data.user.id,
      p_token_hash: input.tokenHash,
      p_nickname: input.nickname,
      p_avatar: input.avatar,
      p_part: input.part,
      p_favorite_band: input.favoriteBand,
      p_bio: input.bio
    });
    throwIfError(error, "invite redemption");
    const row = (Array.isArray(data) ? data[0] : data) as ProfileRow | undefined;
    if (row) return { user: toUser(row), expiresAt: row.expires_at || "" };
  } catch (error) {
    const revokeResult = await supabase
      .from("matti_sessions")
      .update({ revoked_at: new Date().toISOString() })
      .eq("token_hash", input.tokenHash);
    if (revokeResult.error) console.error("Could not revoke uncertain invite session", revokeResult.error.message);
    const cleanup = await supabase.auth.admin.deleteUser(authResult.data.user.id);
    if (cleanup.error) console.error("Could not remove unused Supabase Auth user", cleanup.error.message);
    throw error;
  }

  const cleanup = await supabase.auth.admin.deleteUser(authResult.data.user.id);
  throwIfError(cleanup.error, "unused auth user cleanup");
  return null;
}

export async function validateSupabaseSession(tokenHash: string): Promise<User | null> {
  const { data, error } = await getSupabaseAdmin().rpc("matti_validate_session", {
    p_token_hash: tokenHash
  });
  throwIfError(error, "session validation");
  const row = (Array.isArray(data) ? data[0] : data) as ProfileRow | undefined;
  return row ? toUser(row) : null;
}

export async function revokeSupabaseSession(tokenHash: string): Promise<void> {
  const { error } = await getSupabaseAdmin()
    .from("matti_sessions")
    .update({ revoked_at: new Date().toISOString() })
    .eq("token_hash", tokenHash)
    .is("revoked_at", null);
  throwIfError(error, "session revocation");
}

export async function getSupabaseProfile(userId: string): Promise<User | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("matti_profiles")
    .select("user_id,nickname,avatar,school_name,part,favorite_band,bio,role,fiscal_year,muted_until,invite_code_id")
    .eq("user_id", userId)
    .maybeSingle();
  throwIfError(error, "profile lookup");
  return data ? toUser(data as ProfileRow) : null;
}

export async function getSupabaseProfiles(): Promise<User[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("matti_profiles")
    .select("user_id,nickname,avatar,school_name,part,favorite_band,bio,role,fiscal_year,muted_until,invite_code_id");
  throwIfError(error, "profile list");
  return (data || []).map((profile) => toUser(profile as ProfileRow));
}

export async function getSupabaseMutedProfiles(): Promise<Array<{ userId: string; mutedUntil: number }>> {
  const { data, error } = await getSupabaseAdmin()
    .from("matti_profiles")
    .select("user_id,muted_until")
    .not("muted_until", "is", null);
  throwIfError(error, "mute list");
  return (data || []).flatMap((profile) => profile.muted_until
    ? [{ userId: profile.user_id, mutedUntil: Date.parse(profile.muted_until) }]
    : []);
}

export async function getSupabaseReports(): Promise<Report[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("matti_reports")
    .select("id,reporter_id,target_user_id,reason,created_at")
    .in("status", ["open", "reviewing"])
    .order("created_at", { ascending: false });
  throwIfError(error, "report list");
  const rows = data || [];
  const userIds = [...new Set(rows.flatMap((report) => [report.reporter_id, report.target_user_id]))];
  if (!userIds.length) return [];
  const { data: profiles, error: profileError } = await getSupabaseAdmin()
    .from("matti_profiles")
    .select("user_id,nickname")
    .in("user_id", userIds);
  throwIfError(profileError, "report profile lookup");
  const nicknames = new Map((profiles || []).map((profile) => [profile.user_id, profile.nickname]));
  return rows.map((report) => ({
    id: report.id,
    reporter: nicknames.get(report.reporter_id) || "退会済みユーザー",
    reportedNickname: nicknames.get(report.target_user_id) || "退会済みユーザー",
    reason: report.reason,
    createdAt: report.created_at
  }));
}

export async function getSupabaseTopics(): Promise<Array<{
  id: string;
  current_topic: string | null;
  topic_updated_at: string | null;
}>> {
  const { data, error } = await getSupabaseAdmin()
    .from("matti_tables")
    .select("id,current_topic,topic_updated_at");
  throwIfError(error, "table topic load");
  return data || [];
}

export async function updateSupabaseTopic(tableId: string, topic: string): Promise<void> {
  const { data, error } = await getSupabaseAdmin()
    .from("matti_tables")
    .update({ current_topic: topic, topic_updated_at: new Date().toISOString() })
    .eq("id", tableId)
    .select("id")
    .maybeSingle();
  throwIfError(error, "table topic update");
  if (!data) throw new Error(`Supabase table topic update failed: table ${tableId} not found.`);
}

export async function clearSupabaseDailyChatState(): Promise<void> {
  const { error } = await getSupabaseAdmin().rpc("matti_clear_daily_chat_state");
  throwIfError(error, "daily chat reset");
}

export async function getMutedUntil(userId: string): Promise<number | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("matti_profiles")
    .select("muted_until")
    .eq("user_id", userId)
    .maybeSingle();
  throwIfError(error, "mute lookup");
  return data?.muted_until ? Date.parse(data.muted_until) : null;
}

export async function updateSupabaseMute(userId: string, mutedUntil: Date | null): Promise<void> {
  const { data, error } = await getSupabaseAdmin()
    .from("matti_profiles")
    .update({ muted_until: mutedUntil?.toISOString() || null, updated_at: new Date().toISOString() })
    .eq("user_id", userId)
    .select("user_id")
    .maybeSingle();
  throwIfError(error, "mute update");
  if (!data) throw new Error("Supabase mute update failed: profile not found.");
}

export async function persistReport(report: Omit<Report, "id" | "createdAt"> & {
  reporterId: string;
  targetUserId: string;
  tableId: string;
}): Promise<string> {
  const { data, error } = await getSupabaseAdmin().from("matti_reports")
    .insert({
      reporter_id: report.reporterId,
      target_user_id: report.targetUserId,
      table_id: report.tableId,
      reason: report.reason,
      status: "open"
    })
    .select("id")
    .single();
  throwIfError(error, "report insert");
  if (!data) throw new Error("Supabase report insert failed: no report ID was returned.");
  return data.id;
}

export async function insertInvitation(input: {
  code: string;
  passphraseHash: string;
  schoolName: string;
  role: "member" | "sub_mod" | "admin";
  maxUses: number;
  expiresAt: string;
}): Promise<void> {
  const { error } = await getSupabaseAdmin().from("matti_invite_codes").insert({
    code: hashInviteCode(input.code),
    passphrase_hash: input.passphraseHash,
    school_name: input.schoolName,
    role: input.role,
    max_uses: input.maxUses,
    expires_at: input.expiresAt,
    is_active: true
  });
  throwIfError(error, "invitation creation");
}

