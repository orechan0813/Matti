// server/store.ts
import { createHash, randomUUID } from "node:crypto";
var alwaysOpen = process.env.ALWAYS_OPEN === "true";
var tables = [
  { id: "table-1", name: "\u7A93\u304E\u308F", x: 35, y: 38, currentTopic: null, lastTopicAt: 0, messagesSinceTopic: 0, messages: [], poll: { question: "\u30A8\u30D5\u30A7\u30AF\u30BF\u30FC\u6D3E\uFF1F\u30DE\u30EB\u30C1\u6D3E\uFF1F", options: ["\u5358\u4F53\u6D3E", "\u30DE\u30EB\u30C1\u6D3E"], votes: /* @__PURE__ */ new Map() } },
  { id: "table-2", name: "\u30EC\u30B3\u30FC\u30C9\u68DA", x: 67, y: 35, currentTopic: null, lastTopicAt: 0, messagesSinceTopic: 0, messages: [], poll: { question: "\u6B21\u306B\u30B3\u30D4\u30FC\u3059\u308B\u306A\u3089\uFF1F", options: ["\u65B0\u66F2", "\u5B9A\u756A\u66F2"], votes: /* @__PURE__ */ new Map() } },
  { id: "table-3", name: "\u30B9\u30C6\u30FC\u30B8\u524D", x: 47, y: 70, currentTopic: null, lastTopicAt: 0, messagesSinceTopic: 0, messages: [], poll: { question: "\u7DF4\u7FD2\u5F8C\u306E\u304A\u697D\u3057\u307F\u306F\uFF1F", options: ["\u65B0\u66F2\u63A2\u3057", "\u6A5F\u6750\u30C8\u30FC\u30AF"], votes: /* @__PURE__ */ new Map() } }
];
function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

// server/supabase.ts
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
async function validateSupabaseSession(tokenHash) {
  const { data, error } = await getSupabaseAdmin().rpc("matti_validate_session", {
    p_token_hash: tokenHash
  });
  throwIfError(error, "session validation");
  const row = Array.isArray(data) ? data[0] : data;
  return row ? toUser(row) : null;
}
async function getSupabaseProfiles(userIds) {
  let query = getSupabaseAdmin().from("matti_profiles").select("user_id,nickname,avatar,avatar_sprite,school_name,part,favorite_band,bio,role,fiscal_year,muted_until,invite_code_id,activity_area,official_instagram_url,official_x_url,official_youtube_url");
  if (userIds) {
    if (!userIds.length) return [];
    query = query.in("user_id", userIds);
  }
  const { data, error } = await query;
  throwIfError(error, "profile list");
  return (data || []).map((profile) => toUser(profile));
}
async function getSupabaseMutedProfiles() {
  const { data, error } = await getSupabaseAdmin().from("matti_profiles").select("user_id,muted_until").not("muted_until", "is", null);
  throwIfError(error, "mute list");
  return (data || []).flatMap((profile) => profile.muted_until ? [{ userId: profile.user_id, mutedUntil: Date.parse(profile.muted_until) }] : []);
}
async function getSupabaseReports() {
  const { data, error } = await getSupabaseAdmin().from("matti_reports").select("id,reporter_id,target_user_id,reason,created_at").in("status", ["open", "reviewing"]).order("created_at", { ascending: false });
  throwIfError(error, "report list");
  const rows = data || [];
  const userIds = [...new Set(rows.flatMap((report) => [report.reporter_id, report.target_user_id]))];
  if (!userIds.length) return [];
  const { data: profiles, error: profileError } = await getSupabaseAdmin().from("matti_profiles").select("user_id,nickname").in("user_id", userIds);
  throwIfError(profileError, "report profile lookup");
  const nicknames = new Map((profiles || []).map((profile) => [profile.user_id, profile.nickname]));
  return rows.map((report) => ({
    id: report.id,
    reporter: nicknames.get(report.reporter_id) || "\u9000\u4F1A\u6E08\u307F\u30E6\u30FC\u30B6\u30FC",
    reportedNickname: nicknames.get(report.target_user_id) || "\u9000\u4F1A\u6E08\u307F\u30E6\u30FC\u30B6\u30FC",
    reason: report.reason,
    createdAt: report.created_at
  }));
}
async function getSupabaseTopics() {
  const { data, error } = await getSupabaseAdmin().from("matti_tables").select("id,current_topic,topic_updated_at");
  throwIfError(error, "table topic load");
  return data || [];
}
async function getSupabaseBoardPosts() {
  const { data, error } = await getSupabaseAdmin().from("matti_board_posts").select("id,band_name,school_name,part,body,created_at,expires_at").gt("expires_at", (/* @__PURE__ */ new Date()).toISOString()).order("created_at", { ascending: false }).limit(100);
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
async function getSupabasePollVotes() {
  const { data, error } = await getSupabaseAdmin().from("matti_poll_votes").select("table_id,user_id,choice");
  throwIfError(error, "poll vote list");
  return data || [];
}
async function getRoomOverride(target) {
  const { data, error } = await getSupabaseAdmin().from("matti_room_overrides").select("action,expires_at,updated_at").eq("target_key", target).gt("expires_at", (/* @__PURE__ */ new Date()).toISOString()).maybeSingle();
  throwIfError(error, "room override lookup");
  return data ? { action: data.action, expiresAt: data.expires_at, startsAt: data.updated_at } : null;
}
var ROOM_PATROL_INTERVAL_MS = 15 * 6e4;

// server/room-hours.ts
function isWithinRoomHours(date = /* @__PURE__ */ new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Tokyo",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const minute = Number(values.hour) * 60 + Number(values.minute);
  return (values.weekday === "Wed" || values.weekday === "Sat") && minute >= 20 * 60 + 30 && minute < 21 * 60 + 30;
}
function getEffectiveRoomOverride(schoolName, overrides, now = /* @__PURE__ */ new Date()) {
  for (const target of [`school:${schoolName}`, "all"]) {
    const override = overrides.get(target);
    if (override && Date.parse(override.expiresAt) > now.getTime()) return override;
  }
  return null;
}
async function isRoomOpenFor(schoolName, lookup, fallbackOpen, now = /* @__PURE__ */ new Date()) {
  const overrides = /* @__PURE__ */ new Map();
  const [schoolOverride, globalOverride] = await Promise.all([
    lookup(`school:${schoolName}`),
    lookup("all")
  ]);
  if (schoolOverride) overrides.set(`school:${schoolName}`, schoolOverride);
  if (globalOverride) overrides.set("all", globalOverride);
  const override = getEffectiveRoomOverride(schoolName, overrides, now);
  return override ? override.action === "open" : fallbackOpen();
}

// server/room-state-handler.ts
var defaultDependencies = {
  environment: process.env,
  validateSession: validateSupabaseSession,
  getProfiles: getSupabaseProfiles,
  getReports: getSupabaseReports,
  getMutedProfiles: getSupabaseMutedProfiles,
  getTopics: getSupabaseTopics,
  getBoards: getSupabaseBoardPosts,
  getPollVotes: getSupabasePollVotes,
  isRoomOpen: (schoolName) => isRoomOpenFor(
    schoolName,
    getRoomOverride,
    () => process.env.ALWAYS_OPEN === "true" || isWithinRoomHours()
  )
};
function authorizationToken(headers) {
  const authorization = Object.entries(headers).find(([name]) => name.toLowerCase() === "authorization")?.[1];
  const value = Array.isArray(authorization) ? authorization[0] : authorization;
  return value?.match(/^Bearer\s+(.+)$/iu)?.[1];
}
function createRoomState(user, profiles, reports, mutedProfiles, topics, open, alwaysOpen2, contactUrl, boards, pollVotes) {
  const topicById = new Map(topics.map((topic) => [topic.id, topic]));
  const mutedUntilById = new Map(mutedProfiles.map((mute) => [mute.userId, mute.mutedUntil]));
  const votesByTable = /* @__PURE__ */ new Map();
  for (const vote of pollVotes) votesByTable.set(vote.table_id, [...votesByTable.get(vote.table_id) || [], vote]);
  return {
    currentUser: user,
    open,
    alwaysOpen: alwaysOpen2,
    closedByAdmin: false,
    message: "\u5343\u8449\u306E\u9593",
    tables: tables.map((table) => {
      const persistedTopic = topicById.get(table.id);
      return {
        id: table.id,
        name: table.name,
        x: table.x,
        y: table.y,
        currentTopic: persistedTopic?.current_topic ?? table.currentTopic,
        poll: {
          question: table.poll.question,
          options: table.poll.options,
          votes: [
            (votesByTable.get(table.id) || []).filter((vote) => vote.choice === 0).length,
            (votesByTable.get(table.id) || []).filter((vote) => vote.choice === 1).length
          ],
          voted: (votesByTable.get(table.id) || []).find((vote) => vote.user_id === user.id)?.choice
        }
      };
    }),
    boards,
    reports: user.role === "member" ? [] : reports,
    mutedUsers: user.role === "admin" ? profiles.flatMap((profile) => {
      const mutedUntil = mutedUntilById.get(profile.id);
      return mutedUntil && mutedUntil > Date.now() ? [{ id: profile.id, nickname: profile.nickname, mutedUntil: new Date(mutedUntil).toISOString() }] : [];
    }) : [],
    members: profiles.map(({ id, schoolName, bandName, part, tagline, activityArea, officialInstagram, officialX, officialYouTube }) => ({
      id,
      schoolName,
      bandName,
      part,
      tagline,
      activityArea,
      officialInstagram,
      officialX,
      officialYouTube
    })),
    usersOnline: 0,
    contactUrl
  };
}
async function roomStateHandler(request, response, overrides = {}) {
  const dependencies = { ...defaultDependencies, ...overrides };
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    response.status(405).json({ error: "GET\u3067\u53D6\u5F97\u3057\u3066\u304F\u3060\u3055\u3044\u3002" });
    return;
  }
  const token = authorizationToken(request.headers);
  if (!token) {
    response.status(401).json({ error: "\u3082\u3046\u4E00\u5EA6\u62DB\u5F85\u8A8D\u8A3C\u3057\u3066\u304F\u3060\u3055\u3044\u3002" });
    return;
  }
  try {
    const user = await dependencies.validateSession(hash(token));
    if (!user) {
      response.status(401).json({ error: "\u3082\u3046\u4E00\u5EA6\u62DB\u5F85\u8A8D\u8A3C\u3057\u3066\u304F\u3060\u3055\u3044\u3002" });
      return;
    }
    const [profiles, reports, mutedProfiles, topics, open, boards, pollVotes] = await Promise.all([
      dependencies.getProfiles(),
      user.role === "member" ? Promise.resolve([]) : dependencies.getReports(),
      user.role === "admin" ? dependencies.getMutedProfiles() : Promise.resolve([]),
      dependencies.getTopics(),
      dependencies.isRoomOpen(user.schoolName),
      dependencies.getBoards(),
      dependencies.getPollVotes()
    ]);
    response.status(200).json(createRoomState(
      user,
      profiles,
      reports,
      mutedProfiles,
      topics,
      open,
      dependencies.environment.ALWAYS_OPEN === "true",
      dependencies.environment.OFFICIAL_CONTACT_URL || "",
      boards,
      pollVotes
    ));
  } catch (error) {
    console.error("Vercel room state load failed", error);
    response.status(503).json({ error: "\u90E8\u5C4B\u306E\u72B6\u614B\u3092\u53D6\u5F97\u3067\u304D\u307E\u305B\u3093\u3002" });
  }
}
var room_state_handler_default = roomStateHandler;
export {
  room_state_handler_default as default,
  roomStateHandler
};
