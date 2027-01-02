import {
  claimSupabaseTopicUpdate,
  getSupabaseAdmin,
  getSupabaseProfile,
  getMutedUntil,
  getSupabaseProfiles,
  getSupabaseTopics,
  persistReport,
  recordSupabaseSafetyEvent,
  updateSupabaseMute,
  updateSupabaseTopicIfUnchanged,
  validateSupabaseSession
} from "./supabase.ts";
import { makeConversationSummary } from "./ai.ts";
import { runRoomPatrol } from "./room-patrol.ts";
import { alwaysOpen, hash, roomShutdown, tables } from "./store.ts";
import { isMessageSafe, redactSafetyExcerpt } from "./safety.ts";
import { isRoomOpenFor, isWithinRoomHours } from "./room-hours.ts";
import { getRoomOverride } from "./supabase.ts";
import { canMuteTarget, isNearPoint } from "./policy.ts";
import type { BoardPost, ChatMessage, PlayerAvatar, User } from "../src/types.ts";

interface ApiRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  url?: string;
}

interface ApiResponse {
  setHeader(name: string, value: string): void;
  status(code: number): ApiResponse;
  json(body: unknown): void;
}

interface PresenceRow {
  user_id: string;
  school_name: string;
  x: number;
  y: number;
  direction: PlayerAvatar["direction"];
  sitting_table_id: string | null;
  updated_at: string;
}

let lastRoomPatrolPollCheckAt = 0;
const ROOM_PATROL_POLL_CHECK_INTERVAL_MS = 60_000;

async function checkRoomPatrolFromPresencePoll(): Promise<void> {
  const now = Date.now();
  if (now - lastRoomPatrolPollCheckAt < ROOM_PATROL_POLL_CHECK_INTERVAL_MS) return;
  lastRoomPatrolPollCheckAt = now;
  try {
    await runRoomPatrol({
      emergencyClosed: () => roomShutdown,
      alwaysOpen: () => alwaysOpen
    });
  } catch (error) {
    console.error("Presence-triggered room patrol failed", error);
  }
}

function parseBody(body: unknown): Record<string, unknown> | null {
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      return null;
    }
  }
  return body && typeof body === "object" && !Array.isArray(body)
    ? body as Record<string, unknown>
    : null;
}

function requestToken(request: ApiRequest): string | null {
  const authorization = Object.entries(request.headers)
    .find(([name]) => name.toLowerCase() === "authorization")?.[1];
  const value = Array.isArray(authorization) ? authorization[0] : authorization;
  return value?.match(/^Bearer\s+(.+)$/iu)?.[1] || null;
}

function tokyoDayStart(): string {
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
  return new Date(`${date}T00:00:00+09:00`).toISOString();
}

async function authenticatedUser(request: ApiRequest, response: ApiResponse): Promise<{ user: User; token: string } | null> {
  const token = requestToken(request);
  if (!token) {
    response.status(401).json({ error: "もう一度招待認証してください。" });
    return null;
  }
  try {
    const user = await validateSupabaseSession(hash(token));
    if (!user) {
      response.status(401).json({ error: "もう一度招待認証してください。" });
      return null;
    }
    return { user, token };
  } catch (error) {
    console.error("Community API session validation failed", error);
    response.status(503).json({ error: "認証状態を確認できません。" });
    return null;
  }
}

async function roomIsOpen(user: User): Promise<boolean> {
  return isRoomOpenFor(
    user.schoolName,
    getRoomOverride,
    () => process.env.ALWAYS_OPEN === "true" || isWithinRoomHours()
  );
}

async function recentPresence(user: User): Promise<PresenceRow | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("matti_room_presence")
    .select("user_id,school_name,x,y,direction,sitting_table_id,updated_at")
    .eq("user_id", user.id)
    .gt("updated_at", new Date(Date.now() - 15_000).toISOString())
    .maybeSingle();
  if (error) throw new Error(`Supabase presence lookup failed: ${error.message}`);
  return data as PresenceRow | null;
}

async function operationAllowed(
  user: User,
  position: { x: number; y: number } | null,
  target?: { x: number; y: number }
): Promise<string | null> {
  if (!await roomIsOpen(user)) return "お店は閉店中です。";
  const mutedUntil = await getMutedUntil(user.id);
  if (mutedUntil && mutedUntil > Date.now()) return "現在ミュート中のため、この操作はできません。";
  if (!position || (target && !isNearPoint(position, target))) {
    return target ? "目的の場所の近くまで移動してから操作してください。" : null;
  }
  return null;
}

function mapChatRow(row: {
  id: string;
  table_id: string;
  user_id: string;
  nickname: string;
  avatar_color: string;
  part: string;
  body: string;
  created_at: string;
}): ChatMessage {
  return {
    id: row.id,
    tableId: row.table_id,
    user: { id: row.user_id, nickname: row.nickname, avatarColor: row.avatar_color, part: row.part },
    body: row.body,
    createdAt: row.created_at
  };
}

async function refreshHttpChatTopic(tableId: string): Promise<string | null> {
  const topicRow = (await getSupabaseTopics()).find((topic) => topic.id === tableId);
  if (!topicRow) return null;
  const currentTopic = topicRow.current_topic;
  const updatedAt = topicRow.topic_updated_at;
  if (updatedAt && Date.now() - Date.parse(updatedAt) < 60_000) return currentTopic;

  const since = updatedAt || tokyoDayStart();
  const { data, error } = await getSupabaseAdmin().from("matti_http_chat_messages")
    .select("body,created_at")
    .eq("table_id", tableId)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(10);
  if (error) throw new Error(`Supabase chat summary load failed: ${error.message}`);
  if (!data || data.length < 5) return currentTopic;

  const claimedAt = await claimSupabaseTopicUpdate(tableId, updatedAt);
  if (!claimedAt) {
    return (await getSupabaseTopics()).find((topic) => topic.id === tableId)?.current_topic || currentTopic;
  }
  const summary = await makeConversationSummary(data.reverse().map((row) => row.body));
  if (!summary) return currentTopic;
  const updated = await updateSupabaseTopicIfUnchanged(tableId, claimedAt, summary);
  if (!updated) {
    return (await getSupabaseTopics()).find((topic) => topic.id === tableId)?.current_topic || currentTopic;
  }
  const table = tables.find((candidate) => candidate.id === tableId);
  if (table) {
    table.currentTopic = summary;
    table.lastTopicAt = Date.now();
    table.messagesSinceTopic = 0;
  }
  return summary;
}

export async function chatHandler(request: ApiRequest, response: ApiResponse): Promise<void> {
  if (request.method !== "GET" && request.method !== "POST") {
    response.setHeader("Allow", "GET, POST");
    response.status(405).json({ error: "GETまたはPOSTで利用してください。" });
    return;
  }
  const session = await authenticatedUser(request, response);
  if (!session) return;
  const supabase = getSupabaseAdmin();
  try {
    if (request.method === "GET") {
      const tableId = new URL(request.url || "/api/chat", "https://matti.invalid")
        .searchParams.get("tableId");
      const table = tables.find((candidate) => candidate.id === tableId);
      if (!table) {
        response.status(400).json({ error: "チャットを取得するテーブルを指定してください。" });
        return;
      }
      const presence = await recentPresence(session.user);
      if (!await roomIsOpen(session.user)) {
        response.status(403).json({ error: "お店は閉店中です。" });
        return;
      }
      if (!presence || !isNearPoint(presence, table)) {
        response.status(403).json({ error: "テーブルの近くまで移動してから会話を読めます。" });
        return;
      }
      const { data, error } = await supabase.from("matti_http_chat_messages")
        .select("id,table_id,user_id,nickname,avatar_color,part,body,created_at")
        .eq("table_id", table.id)
        .gte("created_at", tokyoDayStart())
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw new Error(`Supabase chat history load failed: ${error.message}`);
      let currentTopic: string | null = null;
      try {
        currentTopic = await refreshHttpChatTopic(table.id);
      } catch (topicError) {
        console.error("HTTP chat topic refresh failed", topicError);
      }
      response.status(200).json({ messages: (data || []).reverse().map(mapChatRow), currentTopic });
      return;
    }

    const body = parseBody(request.body);
    const tableId = typeof body?.tableId === "string" ? body.tableId : "";
    const messageBody = typeof body?.body === "string" ? body.body.trim() : "";
    const table = tables.find((candidate) => candidate.id === tableId);
    if (!table || !messageBody || messageBody.length > 300) {
      response.status(400).json({ error: "テーブルとメッセージ内容を確認してください（300文字まで）。" });
      return;
    }
    const presence = await recentPresence(session.user);
    const denial = await operationAllowed(session.user, presence, table);
    if (denial) {
      response.status(403).json({ error: denial });
      return;
    }

    let safe: boolean;
    try {
      safe = await isMessageSafe(messageBody);
    } catch (error) {
      console.error("HTTP chat safety check failed", error);
      response.status(503).json({ error: "安全確認を完了できませんでした。時間をおいて再度お試しください。" });
      return;
    }
    if (!safe) {
      await recordSupabaseSafetyEvent({
        event_type: "filter_block",
        table_id: table.name,
        excerpt: redactSafetyExcerpt(messageBody)
      });
      response.status(400).json({ error: "安全フィルターにより送信できませんでした。" });
      return;
    }
    if (!await roomIsOpen(session.user)) {
      response.status(403).json({ error: "お店は閉店中です。" });
      return;
    }
    const { data, error } = await supabase.from("matti_http_chat_messages")
      .insert({
        table_id: table.id,
        user_id: session.user.id,
        nickname: session.user.nickname,
        avatar_color: session.user.avatarColor,
        part: session.user.part,
        body: messageBody
      })
      .select("id,table_id,user_id,nickname,avatar_color,part,body,created_at")
      .single();
    if (error) throw new Error(`Supabase chat message insert failed: ${error.message}`);
    response.status(201).json({ message: mapChatRow(data) });
  } catch (error) {
    console.error("HTTP chat request failed", error);
    response.status(503).json({ error: "チャットを処理できませんでした。" });
  }
}

function mapBoardRow(row: {
  id: string;
  band_name: string;
  school_name: string;
  part: string;
  body: string;
  created_at: string;
  expires_at: string;
}): BoardPost {
  return {
    id: row.id,
    bandName: row.band_name,
    schoolName: row.school_name,
    part: row.part,
    body: row.body,
    createdAt: row.created_at,
    expiresAt: row.expires_at
  };
}

export async function boardHandler(request: ApiRequest, response: ApiResponse): Promise<void> {
  if (request.method !== "GET" && request.method !== "POST") {
    response.setHeader("Allow", "GET, POST");
    response.status(405).json({ error: "GETまたはPOSTで利用してください。" });
    return;
  }
  const session = await authenticatedUser(request, response);
  if (!session) return;
  const supabase = getSupabaseAdmin();
  try {
    if (request.method === "GET") {
      const { data, error } = await supabase.from("matti_board_posts")
        .select("id,band_name,school_name,part,body,created_at,expires_at")
        .gt("expires_at", new Date().toISOString())
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw new Error(`Supabase board list failed: ${error.message}`);
      response.status(200).json({ posts: (data || []).map(mapBoardRow) });
      return;
    }

    const body = parseBody(request.body);
    const bandName = typeof body?.bandName === "string" ? body.bandName.trim() : "";
    const postBody = typeof body?.body === "string" ? body.body.trim() : "";
    if (!bandName || bandName.length > 40 || !postBody || postBody.length > 180) {
      response.status(400).json({ error: "バンド名と募集内容を入力してください（内容は180文字まで）。" });
      return;
    }
    const presence = await recentPresence(session.user);
    const denial = await operationAllowed(session.user, presence, { x: 84, y: 14 });
    if (denial) {
      response.status(403).json({ error: denial });
      return;
    }
    let safe: boolean;
    try {
      safe = await isMessageSafe(`${bandName} ${postBody}`);
    } catch (error) {
      console.error("Board safety check failed", error);
      response.status(503).json({ error: "安全確認を完了できませんでした。時間をおいて再度お試しください。" });
      return;
    }
    if (!safe) {
      await recordSupabaseSafetyEvent({
        event_type: "filter_block",
        table_id: "対バン黒板",
        excerpt: redactSafetyExcerpt(`${bandName} ${postBody}`)
      });
      response.status(400).json({ error: "安全フィルターにより投稿できませんでした。" });
      return;
    }
    if (!await roomIsOpen(session.user)) {
      response.status(403).json({ error: "お店は閉店中です。" });
      return;
    }
    const expiresAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await supabase.from("matti_board_posts")
      .insert({
        user_id: session.user.id,
        band_name: bandName,
        school_name: session.user.schoolName,
        part: session.user.part,
        body: postBody,
        expires_at: expiresAt
      })
      .select("id,band_name,school_name,part,body,created_at,expires_at")
      .single();
    if (error) throw new Error(`Supabase board post insert failed: ${error.message}`);
    response.status(201).json({ post: mapBoardRow(data) });
  } catch (error) {
    console.error("Board API request failed", error);
    response.status(503).json({ error: "黒板を処理できませんでした。" });
  }
}

export async function presenceHandler(request: ApiRequest, response: ApiResponse): Promise<void> {
  if (request.method !== "GET" && request.method !== "POST") {
    response.setHeader("Allow", "GET, POST");
    response.status(405).json({ error: "GETまたはPOSTで利用してください。" });
    return;
  }
  const session = await authenticatedUser(request, response);
  if (!session) return;
  const supabase = getSupabaseAdmin();
  try {
    if (request.method === "GET") {
      const { data, error } = await supabase.from("matti_room_presence")
        .select("user_id,school_name,x,y,direction,sitting_table_id,updated_at")
        .gt("updated_at", new Date(Date.now() - 15_000).toISOString());
      if (error) throw new Error(`Supabase room presence load failed: ${error.message}`);
      const rows = (data || []) as PresenceRow[];
      const profiles = await getSupabaseProfiles(rows.map((row) => row.user_id));
      const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
      const players = rows.flatMap((row) => {
        const profile = profileById.get(row.user_id);
        return profile ? [{
          id: profile.id,
          nickname: profile.nickname,
          part: profile.part,
          avatarColor: profile.avatarColor,
          avatarId: profile.avatarId,
          x: row.x,
          y: row.y,
          direction: row.direction,
          movingUntil: Date.now() + 200,
          sittingTableId: row.sitting_table_id
        }] : [];
      });
      response.status(200).json({ players });
      return;
    }

    const body = parseBody(request.body);
    const x = body?.x;
    const y = body?.y;
    const direction = body?.direction;
    const tableId = body?.sittingTableId;
    if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)
      || x < 5 || x > 95 || y < 5 || y > 95
      || (direction !== "up" && direction !== "down" && direction !== "left" && direction !== "right")
      || (tableId !== null && (typeof tableId !== "string" || !tables.some((table) => table.id === tableId)))) {
      response.status(400).json({ error: "プレイヤー状態を確認してください。" });
      return;
    }
    if (!await roomIsOpen(session.user)) {
      response.status(403).json({ error: "お店は閉店中です。" });
      return;
    }
    const previousPosition = await recentPresence(session.user);
    const previousPoint = previousPosition || { x: 48, y: 59, updated_at: new Date(Date.now() - 2000).toISOString() };
    const elapsedSeconds = Math.min(30, Math.max(0, (Date.now() - Date.parse(previousPoint.updated_at)) / 1000));
    const maxDistance = elapsedSeconds * 20 + 3;
    if (Math.hypot(x - previousPoint.x, y - previousPoint.y) > maxDistance) {
      response.status(400).json({ error: "移動状態を同期できませんでした。少し待って再試行してください。" });
      return;
    }
    const sittingTableId: string | null = typeof tableId === "string" ? tableId : null;
    if (sittingTableId) {
      const table = tables.find((candidate) => candidate.id === sittingTableId)!;
      if (!isNearPoint({ x, y }, table)) {
        response.status(400).json({ error: "テーブルの近くで着席してください。" });
        return;
      }
    }
    if (!await roomIsOpen(session.user)) {
      response.status(403).json({ error: "お店は閉店中です。" });
      return;
    }
    const { error } = await supabase.from("matti_room_presence").upsert({
      user_id: session.user.id,
      school_name: session.user.schoolName,
      x,
      y,
      direction,
      sitting_table_id: sittingTableId,
      updated_at: new Date().toISOString()
    });
    if (error) throw new Error(`Supabase room presence update failed: ${error.message}`);
    await checkRoomPatrolFromPresencePoll();
    response.status(200).json({ ok: true });
  } catch (error) {
    console.error("Room presence API request failed", error);
    response.status(503).json({ error: "部屋の参加状態を同期できませんでした。" });
  }
}

export async function voteHandler(request: ApiRequest, response: ApiResponse): Promise<void> {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    response.status(405).json({ error: "POSTで送信してください。" });
    return;
  }
  const session = await authenticatedUser(request, response);
  if (!session) return;
  const body = parseBody(request.body);
  const tableId = typeof body?.tableId === "string" ? body.tableId : "";
  const choice = body?.choice;
  const table = tables.find((candidate) => candidate.id === tableId);
  if (!table || (choice !== 0 && choice !== 1)) {
    response.status(400).json({ error: "投票内容を確認してください。" });
    return;
  }
  try {
    const presence = await recentPresence(session.user);
    const denial = await operationAllowed(session.user, presence, table);
    if (denial) {
      response.status(403).json({ error: denial });
      return;
    }
    const { error } = await getSupabaseAdmin().from("matti_poll_votes").upsert({
      table_id: table.id,
      user_id: session.user.id,
      choice,
      updated_at: new Date().toISOString()
    });
    if (error) throw new Error(`Supabase poll vote update failed: ${error.message}`);
    response.status(200).json({ ok: true });
  } catch (error) {
    console.error("Poll vote API request failed", error);
    response.status(503).json({ error: "投票を保存できませんでした。" });
  }
}

async function reportedChatMessage(messageId: string): Promise<{
  user_id: string;
  table_id: string;
} | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("matti_http_chat_messages")
    .select("user_id,table_id")
    .eq("id", messageId)
    .maybeSingle();
  if (error) throw new Error(`Supabase reported message lookup failed: ${error.message}`);
  return data;
}

export async function reportHandler(request: ApiRequest, response: ApiResponse): Promise<void> {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    response.status(405).json({ error: "POSTで送信してください。" });
    return;
  }
  const session = await authenticatedUser(request, response);
  if (!session) return;
  const body = parseBody(request.body);
  const targetId = typeof body?.userId === "string" ? body.userId : "";
  const messageId = typeof body?.messageId === "string" ? body.messageId : "";
  try {
    const message = await reportedChatMessage(messageId);
    const target = await getSupabaseProfile(targetId);
    const table = message ? tables.find((candidate) => candidate.id === message.table_id) : undefined;
    if (!message || !target || !table || message.user_id !== target.id || target.id === session.user.id) {
      response.status(400).json({ error: "通報対象を確認してください。" });
      return;
    }
    const position = await recentPresence(session.user);
    const denial = await operationAllowed(session.user, position, table);
    if (denial) {
      response.status(403).json({ error: denial });
      return;
    }
    await persistReport({
      reporter: session.user.nickname,
      reportedNickname: target.nickname,
      reason: "発言への通報",
      reporterId: session.user.id,
      targetUserId: target.id,
      tableId: table.id
    });
    response.status(201).json({ ok: true });
  } catch (error) {
    console.error("Chat report API request failed", error);
    response.status(503).json({ error: "通報を保存できませんでした。" });
  }
}

export async function muteHandler(request: ApiRequest, response: ApiResponse): Promise<void> {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    response.status(405).json({ error: "POSTで送信してください。" });
    return;
  }
  const session = await authenticatedUser(request, response);
  if (!session) return;
  const body = parseBody(request.body);
  const targetId = typeof body?.userId === "string" ? body.userId : "";
  const messageId = typeof body?.messageId === "string" ? body.messageId : "";
  try {
    const message = await reportedChatMessage(messageId);
    const target = await getSupabaseProfile(targetId);
    const table = message ? tables.find((candidate) => candidate.id === message.table_id) : undefined;
    if (!message || !target || !table || message.user_id !== target.id) {
      response.status(400).json({ error: "ミュート対象を確認してください。" });
      return;
    }
    if (!canMuteTarget(session.user, target)) {
      response.status(403).json({ error: "このユーザーをミュートする権限がありません。" });
      return;
    }
    const position = await recentPresence(session.user);
    const denial = await operationAllowed(session.user, position, table);
    if (denial) {
      response.status(403).json({ error: denial });
      return;
    }
    await updateSupabaseMute(target.id, new Date(Date.now() + 10 * 60 * 1000));
    response.status(200).json({ ok: true });
  } catch (error) {
    console.error("Chat moderation API request failed", error);
    response.status(503).json({ error: "一時ミュートを設定できませんでした。" });
  }
}

export async function communityHandler(request: ApiRequest, response: ApiResponse): Promise<void> {
  const route = new URL(request.url || "/api/community", "https://matti.invalid")
    .searchParams.get("route");
  switch (route) {
    case "chat":
      await chatHandler(request, response);
      return;
    case "board":
      await boardHandler(request, response);
      return;
    case "presence":
      await presenceHandler(request, response);
      return;
    case "vote":
      await voteHandler(request, response);
      return;
    case "profile":
      await profileHandler(request, response);
      return;
    case "reports":
      await reportHandler(request, response);
      return;
    case "mute":
      await muteHandler(request, response);
      return;
    default:
      response.status(404).json({ error: "APIルートが見つかりません。" });
  }
}

export function validOfficialUrl(value: unknown, hosts: string[]): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || !hosts.includes(url.hostname.toLowerCase()) || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function normalizeInstagram(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const input = value.trim();
  const candidate = /^https:\/\//iu.test(input) ? validOfficialUrl(input, ["instagram.com", "www.instagram.com"])
    : /^[A-Za-z0-9._]{1,30}$/u.test(input.replace(/^@/u, ""))
      ? `https://www.instagram.com/${input.replace(/^@/u, "")}/`
      : null;
  return candidate;
}

export async function profileHandler(request: ApiRequest, response: ApiResponse): Promise<void> {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    response.status(405).json({ error: "POSTで送信してください。" });
    return;
  }
  const session = await authenticatedUser(request, response);
  if (!session) return;
  const body = parseBody(request.body);
  const bandName = typeof body?.bandName === "string" ? body.bandName.trim() : "";
  const activityArea = typeof body?.activityArea === "string" ? body.activityArea.trim() : "";
  const tagline = typeof body?.tagline === "string" ? body.tagline.trim() : "";
  if (bandName.length > 40 || activityArea.length > 60 || tagline.length > 120) {
    response.status(400).json({ error: "名刺の各項目の文字数を確認してください。" });
    return;
  }
  const instagram = normalizeInstagram(body?.officialInstagram);
  const officialX = body?.officialX ? validOfficialUrl(body.officialX, ["x.com", "www.x.com", "twitter.com", "www.twitter.com"]) : null;
  const officialYouTube = body?.officialYouTube ? validOfficialUrl(body.officialYouTube, ["youtube.com", "www.youtube.com", "youtu.be", "www.youtu.be"]) : null;
  if ((body?.officialInstagram && !instagram) || (body?.officialX && !officialX) || (body?.officialYouTube && !officialYouTube)) {
    response.status(400).json({ error: "公式SNSにはInstagram・X・YouTubeのHTTPS URLまたはInstagram IDを入力してください。" });
    return;
  }
  try {
    const { data, error } = await getSupabaseAdmin().from("matti_profiles")
      .update({
        favorite_band: bandName,
        bio: tagline,
        activity_area: activityArea,
        official_instagram_url: instagram,
        official_x_url: officialX,
        official_youtube_url: officialYouTube,
        updated_at: new Date().toISOString()
      })
      .eq("user_id", session.user.id)
      .select("user_id")
      .maybeSingle();
    if (error) throw new Error(`Supabase profile update failed: ${error.message}`);
    if (!data) {
      response.status(404).json({ error: "プロフィールが見つかりません。" });
      return;
    }
    response.status(200).json({ ok: true });
  } catch (error) {
    console.error("Profile API update failed", error);
    response.status(503).json({ error: "名刺を保存できませんでした。" });
  }
}
