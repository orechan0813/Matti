import { createHash, randomInt, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isAvatarId, type AvatarId } from "../src/avatar.ts";
import type { Report, Role, User } from "../src/types.ts";

interface ProfileRow {
  user_id: string;
  nickname: string;
  avatar: string | null;
  avatar_sprite: string | null;
  school_name: string;
  part: string;
  favorite_band: string | null;
  bio: string | null;
  role: string;
  fiscal_year: number;
  muted_until: string | null;
  invite_code_id: string | null;
  activity_area?: string | null;
  official_instagram_url?: string | null;
  official_x_url?: string | null;
  official_youtube_url?: string | null;
  expires_at?: string;
}

export interface InvitationRow {
  id: string;
  code: string;
  label: string;
  passphrase_hash: string;
  school_name: string;
  role: "member" | "sub_mod" | "admin";
  max_uses: number;
  used_count: number;
  expires_at: string;
  is_active: boolean;
  created_at: string;
  school_registration_id: string | null;
}

export interface AdvisorInviteRow {
  id: string;
  label: string;
  school_name: string;
  role: "member" | "sub_mod" | "admin";
  max_uses: number;
  used_count: number;
  expires_at: string;
  is_active: boolean;
  created_at: string;
}

export interface SafetyEventRow {
  id: string;
  event_type: "filter_block" | "ai_warning";
  table_id: string;
  excerpt: string;
  created_at: string;
}

export interface SchoolRegistrationRow {
  id: string;
  source: "school" | "tutti";
  school_name: string;
  club_name: string;
  applicant_name: string;
  applicant_role: string;
  applicant_email: string;
  advisor_email: string;
  tutti_admin_email: string | null;
  activity_memo: string;
  status: "pending" | "approved" | "rejected";
  notification_status: "not_sent" | "pending" | "sent" | "failed";
  submitted_at: string;
  decided_at: string | null;
  invite_code_id: string | null;
}

export interface SchoolApprovalEmailTargets {
  setup_token_id: string;
  registration_id: string;
  school_name: string;
  club_name: string;
  source: "school" | "tutti";
  applicant_name: string;
  applicant_email: string;
  advisor_email: string;
  tutti_admin_email: string | null;
}

export interface SchoolManagementEmailTargets {
  school_name: string;
  source: "school" | "tutti";
  applicant_email: string;
  advisor_email: string;
  tutti_admin_email: string | null;
}

export interface SchoolSetupInfo {
  schoolName: string;
  clubName: string;
  source: "school" | "tutti";
}

export interface SchoolSetupProfile {
  nickname: string;
  avatar: string;
  part: string;
  favoriteBand: string;
  bio: string;
}

export interface RoomOverrideRow {
  action: "open" | "close";
  expiresAt: string;
  startsAt?: string;
}

export interface RoomPatrolOverrideRow extends RoomOverrideRow {
  target: string;
}

export interface RoomPatrolPresenceRow {
  school_name: string;
  sitting_table_id: string | null;
}

const inviteAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";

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

export function generateInviteCode(length = 24): string {
  if (!Number.isInteger(length) || length < 20 || length > 64) {
    throw new Error("Invite code length must be an integer between 20 and 64.");
  }
  return Array.from({ length }, () => inviteAlphabet[randomInt(inviteAlphabet.length)]).join("");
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
    avatarId: isAvatarId(profile.avatar_sprite)
      ? profile.avatar_sprite
      : profile.part === "Gt" || profile.part === "Ba" ? "boy_guitar" : "boy_plain",
    fiscalYear: profile.fiscal_year,
    role,
    activityArea: profile.activity_area || "",
    officialInstagram: profile.official_instagram_url || "",
    officialX: profile.official_x_url || "",
    officialYouTube: profile.official_youtube_url || ""
  };
}

function throwIfError(error: { message: string } | null, operation: string): void {
  if (error) throw new Error(`Supabase ${operation} failed: ${error.message}`);
}

export async function findInvitation(code: string): Promise<InvitationRow | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("matti_invite_codes")
    .select("id,code,label,passphrase_hash,school_name,role,max_uses,used_count,expires_at,is_active,created_at,school_registration_id")
    .eq("code", hashInviteCode(code))
    .maybeSingle();
  throwIfError(error, "invitation lookup");
  return data as InvitationRow | null;
}

export async function getSchoolPassphraseHash(registrationId: string): Promise<string | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("matti_school_settings")
    .select("passphrase_hash")
    .eq("registration_id", registrationId)
    .maybeSingle();
  throwIfError(error, "school passphrase lookup");
  return data?.passphrase_hash || null;
}

export async function loginWithPassphrase(input: {
  schoolName: string;
  nickname: string;
  passphrase: string;
  tokenHash: string;
}): Promise<{ user: User; expiresAt: string } | null> {
  const supabase = getSupabaseAdmin();
  const { data: profiles, error: profileError } = await supabase
    .from("matti_profiles")
    .select("user_id,nickname,avatar,avatar_sprite,school_name,part,favorite_band,bio,role,fiscal_year,muted_until,invite_code_id")
    .eq("school_name", input.schoolName)
    .eq("nickname", input.nickname)
    .limit(2);
  throwIfError(profileError, "login profile lookup");
  if (!profiles || profiles.length !== 1) return null;

  const profile = profiles[0] as ProfileRow;
  if (!profile.invite_code_id) return null;
  const { data: invitation, error: invitationError } = await supabase
    .from("matti_invite_codes")
    .select("passphrase_hash,school_registration_id")
    .eq("id", profile.invite_code_id)
    .maybeSingle();
  throwIfError(invitationError, "login invitation lookup");
  if (!invitation) return null;

  const passphraseHash = invitation.school_registration_id
    ? await getSchoolPassphraseHash(invitation.school_registration_id)
    : invitation.passphrase_hash;
  if (!passphraseHash || !verifyPassphrase(input.passphrase, passphraseHash)) return null;

  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const { error: sessionError } = await supabase.from("matti_sessions").insert({
    token_hash: input.tokenHash,
    user_id: profile.user_id,
    invite_code_id: profile.invite_code_id,
    expires_at: expiresAt
  });
  throwIfError(sessionError, "login session creation");
  return { user: toUser(profile), expiresAt };
}

export async function joinWithInvitation(input: {
  codeHash: string;
  passphraseHash: string;
  tokenHash: string;
  nickname: string;
  avatar: string;
  avatarId: AvatarId;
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
      p_passphrase_hash: input.passphraseHash,
      p_user_id: authResult.data.user.id,
      p_token_hash: input.tokenHash,
      p_nickname: input.nickname,
      p_avatar: input.avatar,
      p_avatar_sprite: input.avatarId,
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

export async function completeSchoolSetup(input: {
  challengeId: string | null;
  setupTokenHash: string;
  passphraseHash: string;
  inviteCodeHash: string;
  label: string;
  maxUses: number;
  expiresAt: string;
}): Promise<{
  registrationId: string;
  schoolName: string;
  clubName: string;
  source: "school" | "tutti";
  inviteId: string;
  maxUses: number;
  expiresAt: string;
} | null> {
  const { data, error } = await getSupabaseAdmin().rpc("matti_complete_school_setup", {
    p_challenge_id: input.challengeId,
    p_token_hash: input.setupTokenHash,
    p_passphrase_hash: input.passphraseHash,
    p_invite_code_hash: input.inviteCodeHash,
    p_label: input.label,
    p_max_uses: input.maxUses,
    p_expires_at: input.expiresAt
  });
  throwIfError(error, "school setup completion");
  const row = (Array.isArray(data) ? data[0] : data) as {
    registration_id: string;
    school_name: string;
    club_name: string;
    source: "school" | "tutti";
    invite_code_id: string;
    max_uses: number;
    expires_at: string;
  } | undefined;
  return row ? {
    registrationId: row.registration_id,
    schoolName: row.school_name,
    clubName: row.club_name,
    source: row.source,
    inviteId: row.invite_code_id,
    maxUses: row.max_uses,
    expiresAt: row.expires_at
  } : null;
}

export async function inspectSchoolSetup(input: {
  challengeId: string | null;
  setupTokenHash: string;
}): Promise<SchoolSetupInfo | null> {
  const { data, error } = await getSupabaseAdmin().rpc("matti_get_school_setup_info", {
    p_challenge_id: input.challengeId,
    p_token_hash: input.setupTokenHash
  });
  throwIfError(error, "school setup token inspection");
  const row = (Array.isArray(data) ? data[0] : data) as {
    school_name: string;
    club_name: string;
    source: "school" | "tutti";
  } | undefined;
  return row ? { schoolName: row.school_name, clubName: row.club_name, source: row.source } : null;
}

export async function requestSchoolManagement(input: {
  schoolName: string;
  email: string;
  challengeId: string;
  tokenHash: string;
  expiresAt: string;
}): Promise<SchoolManagementEmailTargets | null> {
  const { data, error } = await getSupabaseAdmin().rpc("matti_request_school_management", {
    p_school_name: input.schoolName,
    p_email: input.email,
    p_challenge_id: input.challengeId,
    p_token_hash: input.tokenHash,
    p_expires_at: input.expiresAt
  });
  throwIfError(error, "school management token request");
  return (Array.isArray(data) ? data[0] : data) as SchoolManagementEmailTargets | null;
}

export async function manageSchool(input: {
  challengeId: string;
  tokenHash: string;
  action: "rotate" | "change_passphrase";
  passphraseHash: string | null;
  inviteCodeHash: string | null;
  label: string;
  maxUses: number;
  expiresAt: string;
}): Promise<{ status: "ok" | "invalid" | "limit"; inviteId: string | null }> {
  const { data, error } = await getSupabaseAdmin().rpc("matti_manage_school", {
    p_challenge_id: input.challengeId,
    p_token_hash: input.tokenHash,
    p_action: input.action,
    p_passphrase_hash: input.passphraseHash,
    p_invite_code_hash: input.inviteCodeHash,
    p_label: input.label,
    p_max_uses: input.maxUses,
    p_expires_at: input.expiresAt
  });
  throwIfError(error, "school management operation");
  const row = (Array.isArray(data) ? data[0] : data) as {
    result: "ok" | "invalid" | "limit";
    created_invite_id: string | null;
  } | undefined;
  return { status: row?.result || "invalid", inviteId: row?.created_invite_id || null };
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
    .select("user_id,nickname,avatar,avatar_sprite,school_name,part,favorite_band,bio,role,fiscal_year,muted_until,invite_code_id")
    .eq("user_id", userId)
    .maybeSingle();
  throwIfError(error, "profile lookup");
  return data ? toUser(data as ProfileRow) : null;
}

export async function getSupabaseProfiles(userIds?: string[]): Promise<User[]> {
  let query = getSupabaseAdmin()
    .from("matti_profiles")
    .select("user_id,nickname,avatar,avatar_sprite,school_name,part,favorite_band,bio,role,fiscal_year,muted_until,invite_code_id,activity_area,official_instagram_url,official_x_url,official_youtube_url");
  if (userIds) {
    if (!userIds.length) return [];
    query = query.in("user_id", userIds);
  }
  const { data, error } = await query;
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

export async function getSupabaseInvitations(): Promise<AdvisorInviteRow[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("matti_invite_codes")
    .select("id,label,school_name,role,max_uses,used_count,expires_at,is_active,created_at")
    .order("created_at", { ascending: false });
  throwIfError(error, "invitation list");
  return (data || []) as AdvisorInviteRow[];
}

export async function deactivateSupabaseInvitation(id: string): Promise<boolean> {
  const { data, error } = await getSupabaseAdmin()
    .from("matti_invite_codes")
    .update({ is_active: false })
    .eq("id", id)
    .eq("is_active", true)
    .select("id")
    .maybeSingle();
  throwIfError(error, "invitation deactivation");
  return Boolean(data);
}

export async function getSupabaseSafetyEvents(): Promise<SafetyEventRow[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("matti_safety_events")
    .select("id,event_type,table_id,excerpt,created_at")
    .order("created_at", { ascending: false })
    .limit(100);
  throwIfError(error, "safety event list");
  return (data || []) as SafetyEventRow[];
}

export async function persistSchoolRegistration(application: {
  source: "school" | "tutti";
  schoolName: string;
  clubName: string;
  applicantName: string;
  applicantRole: string;
  email: string;
  advisorEmail: string;
  activityMemo: string;
  tuttiAdminEmail?: string;
}): Promise<string> {
  const { data, error } = await getSupabaseAdmin()
    .from("matti_school_registrations")
    .insert({
      source: application.source,
      school_name: application.schoolName,
      club_name: application.clubName,
      applicant_name: application.applicantName,
      applicant_role: application.applicantRole,
      applicant_email: application.email,
      advisor_email: application.advisorEmail,
      tutti_admin_email: application.tuttiAdminEmail || null,
      activity_memo: application.activityMemo
    })
    .select("id")
    .single();
  throwIfError(error, "school registration insert");
  if (!data) throw new Error("Supabase school registration insert failed: no registration ID was returned.");
  return data.id;
}

export async function getSupabaseSchoolRegistrations(): Promise<SchoolRegistrationRow[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("matti_school_registrations")
    .select("id,source,school_name,club_name,applicant_name,applicant_role,applicant_email,advisor_email,tutti_admin_email,activity_memo,status,notification_status,submitted_at,decided_at,invite_code_id")
    .order("submitted_at", { ascending: false })
    .limit(100);
  throwIfError(error, "school registration list");
  return (data || []) as SchoolRegistrationRow[];
}

export async function claimSupabaseSchoolRegistration(input: {
  registrationId: string;
  setupTokenHash: string;
  expiresAt: string;
  decidedBy: string | null;
  setupTokenId: string;
}): Promise<SchoolApprovalEmailTargets | null> {
  const { data, error } = await getSupabaseAdmin().rpc("matti_claim_school_registration", {
    p_registration_id: input.registrationId,
    p_token_hash: input.setupTokenHash,
    p_expires_at: input.expiresAt,
    p_decided_by: input.decidedBy,
    p_setup_token_id: input.setupTokenId
  });
  throwIfError(error, "school registration approval");
  return (Array.isArray(data) ? data[0] : data) as SchoolApprovalEmailTargets | null;
}

export async function updateSchoolRegistrationNotificationStatus(
  registrationId: string,
  status: "sent" | "failed"
): Promise<void> {
  const { data, error } = await getSupabaseAdmin()
    .from("matti_school_registrations")
    .update({ notification_status: status })
    .eq("id", registrationId)
    .eq("status", "approved")
    .select("id")
    .maybeSingle();
  throwIfError(error, "school registration notification status update");
  if (!data) throw new Error("Supabase school registration notification status update failed: registration not found.");
}

export async function rejectSupabaseSchoolRegistration(
  registrationId: string,
  decidedBy: string | null
): Promise<boolean> {
  const { data, error } = await getSupabaseAdmin()
    .from("matti_school_registrations")
    .update({
      status: "rejected",
      decided_at: new Date().toISOString(),
      decided_by: decidedBy
    })
    .eq("id", registrationId)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();
  throwIfError(error, "school registration rejection");
  return Boolean(data);
}

export async function recordSupabaseSafetyEvent(event: Omit<SafetyEventRow, "id" | "created_at">): Promise<void> {
  const { error } = await getSupabaseAdmin().from("matti_safety_events").insert({
    event_type: event.event_type,
    table_id: event.table_id,
    excerpt: event.excerpt.slice(0, 120)
  });
  throwIfError(error, "safety event insert");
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

export async function updateSupabaseTopicIfUnchanged(
  tableId: string,
  expectedUpdatedAt: string | null,
  topic: string
): Promise<boolean> {
  let query = getSupabaseAdmin()
    .from("matti_tables")
    .update({ current_topic: topic, topic_updated_at: new Date().toISOString() })
    .eq("id", tableId);
  query = expectedUpdatedAt
    ? query.eq("topic_updated_at", expectedUpdatedAt)
    : query.is("topic_updated_at", null);
  const { data, error } = await query.select("id").maybeSingle();
  throwIfError(error, "conditional table topic update");
  return Boolean(data);
}

export async function claimSupabaseTopicUpdate(
  tableId: string,
  expectedUpdatedAt: string | null
): Promise<string | null> {
  let query = getSupabaseAdmin()
    .from("matti_tables")
    .update({ topic_updated_at: new Date().toISOString() })
    .eq("id", tableId);
  query = expectedUpdatedAt
    ? query.eq("topic_updated_at", expectedUpdatedAt)
    : query.is("topic_updated_at", null);
  const { data, error } = await query.select("topic_updated_at").maybeSingle();
  throwIfError(error, "table topic update claim");
  return data?.topic_updated_at || null;
}

export async function clearSupabaseDailyChatState(): Promise<void> {
  const supabase = getSupabaseAdmin();
  const [resetResult, httpChatResult, pollVoteResult] = await Promise.all([
    supabase.rpc("matti_clear_daily_chat_state"),
    supabase.from("matti_http_chat_messages").delete().gte("created_at", "1970-01-01T00:00:00.000Z"),
    supabase.from("matti_poll_votes").delete().gte("updated_at", "1970-01-01T00:00:00.000Z")
  ]);
  if (httpChatResult.error) throw new Error(`Supabase HTTP chat reset failed: ${httpChatResult.error.message}`);
  if (resetResult.error) throw new Error(`Supabase daily chat reset failed: ${resetResult.error.message}`);
  if (pollVoteResult.error) throw new Error(`Supabase poll vote reset failed: ${pollVoteResult.error.message}`);
}

export async function getSupabaseBoardPosts(): Promise<import("../src/types.ts").BoardPost[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("matti_board_posts")
    .select("id,band_name,school_name,part,body,created_at,expires_at")
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false })
    .limit(100);
  throwIfError(error, "board list");
  return (data || []).map((row) => ({
    id: row.id,
    bandName: row.band_name,
    schoolName: row.school_name,
    part: row.part,
    body: row.body,
    createdAt: row.created_at,
    expiresAt: row.expires_at
  }));
}

export async function getSupabasePollVotes(): Promise<Array<{ table_id: string; user_id: string; choice: number }>> {
  const { data, error } = await getSupabaseAdmin()
    .from("matti_poll_votes")
    .select("table_id,user_id,choice");
  throwIfError(error, "poll vote list");
  return (data || []) as Array<{ table_id: string; user_id: string; choice: number }>;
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
  label?: string;
  passphraseHash: string;
  schoolName: string;
  role: "member" | "sub_mod" | "admin";
  maxUses: number;
  expiresAt: string;
}): Promise<string> {
  const { data, error } = await getSupabaseAdmin().from("matti_invite_codes")
    .insert({
      code: hashInviteCode(input.code),
      label: input.label || "CLI発行",
      passphrase_hash: input.passphraseHash,
      school_name: input.schoolName,
      role: input.role,
      max_uses: input.maxUses,
      expires_at: input.expiresAt,
      is_active: true
    })
    .select("id")
    .single();
  throwIfError(error, "invitation creation");
  if (!data) throw new Error("Supabase invitation creation failed: no invitation ID was returned.");
  return data.id;
}

export async function upsertDebugInvitation(input: {
  code: string;
  label: string;
  passphraseHash: string;
  schoolName: string;
  maxUses: number;
  expiresAt: string;
}): Promise<string> {
  const { data, error } = await getSupabaseAdmin().from("matti_invite_codes")
    .upsert({
      code: hashInviteCode(input.code),
      label: input.label,
      passphrase_hash: input.passphraseHash,
      school_name: input.schoolName,
      role: "member",
      max_uses: input.maxUses,
      used_count: 0,
      expires_at: input.expiresAt,
      is_active: true,
      school_registration_id: null
    }, { onConflict: "code" })
    .select("id")
    .single();
  throwIfError(error, "debug invitation upsert");
  if (!data) throw new Error("Supabase debug invitation upsert failed: no invitation ID was returned.");
  return data.id;
}

export async function findSchoolNameByRegistrationId(registrationId: string): Promise<string | null> {
  const { data, error } = await getSupabaseAdmin().from("matti_school_registrations")
    .select("school_name")
    .eq("id", registrationId)
    .maybeSingle();
  throwIfError(error, "room override school lookup");
  return data?.school_name || null;
}

export async function getRoomOverride(target: string): Promise<RoomOverrideRow | null> {
  const { data, error } = await getSupabaseAdmin().from("matti_room_overrides")
    .select("action,expires_at,updated_at")
    .eq("target_key", target)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  throwIfError(error, "room override lookup");
  return data ? { action: data.action, expiresAt: data.expires_at, startsAt: data.updated_at } : null;
}

export async function getSupabaseRoomPatrolOverrides(): Promise<RoomPatrolOverrideRow[]> {
  const { data, error } = await getSupabaseAdmin().from("matti_room_overrides")
    .select("target_key,action,expires_at,updated_at")
    .gt("expires_at", new Date().toISOString());
  throwIfError(error, "room patrol override load");
  return (data || []).map((row) => ({
    target: row.target_key,
    action: row.action,
    expiresAt: row.expires_at,
    startsAt: row.updated_at
  }));
}

export async function getSupabaseRoomPatrolPresence(cutoff: string): Promise<RoomPatrolPresenceRow[]> {
  const { data, error } = await getSupabaseAdmin().from("matti_room_presence")
    .select("school_name,sitting_table_id")
    .gt("updated_at", cutoff);
  throwIfError(error, "room patrol presence load");
  return data || [];
}

const ROOM_PATROL_INTERVAL_KEY = "poll-interval";
const ROOM_PATROL_INTERVAL_MS = 15 * 60_000;

export async function isSupabaseRoomPatrolIntervalDue(now: Date): Promise<boolean> {
  const { data, error } = await getSupabaseAdmin().from("matti_room_patrol_slots")
    .select("claimed_at")
    .eq("slot_key", ROOM_PATROL_INTERVAL_KEY)
    .maybeSingle();
  throwIfError(error, "room patrol interval load");
  if (!data) throw new Error("Room patrol interval state is missing; reapply the Supabase migration.");
  return Date.parse(data.claimed_at) <= now.getTime() - ROOM_PATROL_INTERVAL_MS;
}

export async function claimSupabaseRoomPatrolInterval(now: Date): Promise<boolean> {
  const cutoff = new Date(now.getTime() - ROOM_PATROL_INTERVAL_MS).toISOString();
  const { data, error } = await getSupabaseAdmin().from("matti_room_patrol_slots")
    .update({
      status: "claimed",
      claimed_at: now.toISOString(),
      sent_at: null
    })
    .eq("slot_key", ROOM_PATROL_INTERVAL_KEY)
    .lte("claimed_at", cutoff)
    .select("slot_key")
    .maybeSingle();
  throwIfError(error, "room patrol interval claim");
  return Boolean(data);
}

export async function updateSupabaseRoomPatrolInterval(
  status: "sent" | "failed"
): Promise<void> {
  const { error } = await getSupabaseAdmin().from("matti_room_patrol_slots")
    .update({ status, sent_at: status === "sent" ? new Date().toISOString() : null })
    .eq("slot_key", ROOM_PATROL_INTERVAL_KEY);
  throwIfError(error, "room patrol slot update");
}

export async function upsertRoomOverride(input: {
  target: string;
  action: "open" | "close";
  expiresAt: string;
}): Promise<void> {
  const targetKey = input.target === "all" ? "all" : `school:${input.target}`;
  const { error } = await getSupabaseAdmin().from("matti_room_overrides")
    .upsert({
      target_key: targetKey,
      action: input.action,
      expires_at: input.expiresAt,
      updated_at: new Date().toISOString()
    }, { onConflict: "target_key" });
  throwIfError(error, "room override update");
}

