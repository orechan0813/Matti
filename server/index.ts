import "dotenv/config";
import express, { type NextFunction, type Request, type Response } from "express";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import cors from "cors";
import { Server } from "socket.io";
import { makeConversationSummary, makePatrolSummary } from "./ai.ts";
import { roomPatrolHandler } from "./room-patrol-handler.ts";
import { runRoomPatrol } from "./room-patrol.ts";
import { getTableExitPosition, getTableSeatPosition, moveRoomPosition } from "../src/room-geometry.ts";
import { adminRoomOverrideHandler } from "./admin-room-override.ts";
import { joinHandler } from "./join-handler.ts";
import { loginHandler } from "./login-handler.ts";
import { createRoomOverrideCache, isRoomOpenFor, isWithinRoomHours } from "./room-hours.ts";
import {
  activeBoards,
  addReport,
  alwaysOpen,
  clearDailyChatState,
  hash,
  mutes,
  reports,
  roomShutdown,
  setAlwaysOpen,
  setShutdown,
  tables,
  users
} from "./store.ts";
import { isMessageSafe, redactSafetyExcerpt, safetySummaryPrompt } from "./safety.ts";
import {
  forwardSchoolRegistration,
  parseSchoolRegistration
} from "./school-registration.ts";
import { approveSchoolRegistrationAndNotify, schoolSetupHandler } from "./school-setup.ts";
import { canMuteTarget, isNearPoint, roomActionDenial } from "./policy.ts";
import { boardHandler, chatHandler, communityHandler, presenceHandler, profileHandler, voteHandler } from "./community-api.ts";
import {
  clearSupabaseDailyChatState,
  createPassphraseHash,
  deactivateSupabaseInvitation,
  generateInviteCode,
  getSupabaseInvitations,
  getMutedUntil,
  getSupabaseProfile,
  getSupabaseMutedProfiles,
  getSupabasePollVotes,
  getSupabaseProfiles,
  getSupabaseReports,
  getSupabaseSafetyEvents,
  getSupabaseSchoolRegistrations,
  getRoomOverride,
  getSupabaseTopics,
  insertInvitation,
  persistReport,
  persistSchoolRegistration,
  recordSupabaseSafetyEvent,
  rejectSupabaseSchoolRegistration,
  revokeSupabaseSession,
  updateSupabaseMute,
  updateSupabaseTopic,
  validateSupabaseSession
} from "./supabase.ts";
import type { Role, User } from "../src/types.ts";

const app = express();
const httpServer = createServer(app);
const allowedClientOrigins = [...new Set([
  "http://localhost:5173",
  "https://matti-silk.vercel.app",
  ...(process.env.CLIENT_ORIGIN || "").split(",").map((origin) => origin.trim()).filter(Boolean)
])];
const io = new Server(httpServer, {
  cors: { origin: allowedClientOrigins }
});
const port = Number(process.env.PORT) || 3001;
const socketUsers = new Map<string, User>();
const activeSeats = new Map<string, Set<string>>();
const roomOverrideCache = createRoomOverrideCache(getRoomOverride);
const playerPositions = new Map<string, { x: number; y: number }>();
const lastMoveAt = new Map<string, number>();
let chatEpoch = 0;
let checkingClosedRoomSockets = false;

if (process.env.NODE_ENV === "production"
  && (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY)) {
  throw new Error("Production requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
}

app.use(cors({
  origin: allowedClientOrigins,
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  maxAge: 86400
}));
app.use(express.json({ limit: "16kb" }));
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  next();
});

interface AuthenticatedRequest extends Request {
  user?: User;
  authToken?: string;
}

function isRoomOpen(): boolean {
  if (roomShutdown) return false;
  if (alwaysOpen) return true;
  return isWithinRoomHours();
}

async function isRoomOpenForSchool(schoolName: string): Promise<boolean> {
  if (roomShutdown) return false;
  return isRoomOpenFor(schoolName, roomOverrideCache.get, isRoomOpen);
}

async function ejectClosedRoomSockets(): Promise<void> {
  if (checkingClosedRoomSockets) return;
  checkingClosedRoomSockets = true;
  try {
    for (const [socketId, user] of [...socketUsers]) {
      const socket = io.sockets.sockets.get(socketId);
      if (!socket) continue;
      try {
        if (await isRoomOpenForSchool(user.schoolName)) continue;
        socket.emit("room:closed", { closed: true });
        socket.disconnect(true);
      } catch (error) {
        console.error("Closed-room socket check failed", error);
      }
    }
  } finally {
    checkingClosedRoomSockets = false;
  }
}

function tokyoDateKey(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", dateStyle: "short" }).format(new Date());
}

let lastRoomDate = tokyoDateKey();
let wasRoomOpen = isRoomOpen();

function clearRoomChat(): void {
  chatEpoch++;
  clearDailyChatState();
  void clearSupabaseDailyChatState().catch((error: unknown) => {
    console.error("Supabase daily chat reset failed", error);
  });
  activeSeats.clear();
  for (const socket of io.sockets.sockets.values()) {
    for (const room of socket.rooms) {
      if (room.startsWith("table:")) socket.leave(room);
    }
  }
  io.emit("chat:reset");
  for (const table of tables) io.emit("table:seats", { tableId: table.id, count: 0 });
  broadcastState();
}

function checkRoomLifecycle(): void {
  void ejectClosedRoomSockets();
  const date = tokyoDateKey();
  const open = isRoomOpen();
  const shouldClear = date !== lastRoomDate || (wasRoomOpen && !open);
  lastRoomDate = date;
  wasRoomOpen = open;
  if (shouldClear) clearRoomChat();
}

async function requireUser(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  const token = req.header("authorization")?.match(/^Bearer\s+(.+)$/iu)?.[1];
  if (!token) {
    res.status(401).json({ error: "もう一度招待認証してください。" });
    return;
  }
  try {
    const user = await validateSupabaseSession(hash(token));
    if (!user) {
      res.status(401).json({ error: "もう一度招待認証してください。" });
      return;
    }
    req.user = user;
    req.authToken = token;
    users.set(user.id, user);
    next();
  } catch (error) {
    console.error("API session validation failed", error);
    res.status(503).json({ error: "認証状態を確認できません。時間をおいて再度お試しください。" });
  }
}

function getActivePosition(
  userId: string,
  token: string,
  target?: { x: number; y: number }
): { x: number; y: number } | undefined {
  for (const [socketId, member] of socketUsers) {
    const socket = io.sockets.sockets.get(socketId);
    if (member.id !== userId || socket?.data.token !== token) continue;
    const position = playerPositions.get(socketId);
    if (position && (!target || isNearPoint(position, target))) return position;
  }
  return undefined;
}

async function isMuted(userId: string): Promise<boolean> {
  const mutedUntil = await getMutedUntil(userId);
  if (!mutedUntil || mutedUntil <= Date.now()) {
    mutes.delete(userId);
    return false;
  }
  mutes.set(userId, { until: mutedUntil, by: "" });
  return true;
}

async function requireRoomAction(
  user: User,
  token: string,
  res: Response,
  target?: { x: number; y: number },
  targetName = "目的の場所"
): Promise<boolean> {
  try {
    const activeUser = await validateSupabaseSession(hash(token));
    if (!activeUser || activeUser.id !== user.id) {
      res.status(401).json({ error: "もう一度招待認証してください。" });
      return false;
    }
    if (activeUser.role !== user.role) {
      res.status(403).json({ error: "権限が変更されました。画面を再読み込みしてください。" });
      return false;
    }
    const muted = await isMuted(user.id);
    const denial = roomActionDenial({
      open: await isRoomOpenForSchool(user.schoolName),
      muted,
      position: getActivePosition(user.id, token, target),
      target,
      targetName
    });
    if (denial) {
      res.status(403).json({ error: denial });
      return false;
    }
    return true;
  } catch (error) {
    console.error("Room permission check failed", error);
    res.status(503).json({ error: "操作権限を確認できません。時間をおいて再度お試しください。" });
    return false;
  }
}

function hasRole(user: User, roles: Role[]): boolean {
  return roles.includes(user.role);
}

async function sendWebhook(text: string): Promise<boolean> {
  const url = process.env.OPERATIONS_WEBHOOK_URL;
  if (!url) return false;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: text, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(10_000)
    });
    if (!response.ok) {
      console.error(`Operations webhook failed (${response.status})`);
      return false;
    }
    return true;
  } catch (error) {
    console.error("Operations webhook request failed", error);
    return false;
  }
}

async function recordFilterDetection(source: string, message: string): Promise<void> {
  const excerpt = redactSafetyExcerpt(message);
  try {
    await recordSupabaseSafetyEvent({ event_type: "filter_block", table_id: source, excerpt });
  } catch (error) {
    console.error("Safety filter event could not be persisted", error);
  }
  if (!await sendWebhook(`Matti 安全フィルター: ${source} の投稿を遮断しました。\n抜粋: ${excerpt}`)) {
    console.warn("Operations webhook is not configured; a filtered message excerpt was not notified.");
  }
}

function serializeTables(userId: string) {
  return tables.map((table) => {
    const votes = [...table.poll.votes.values()];
    return {
      id: table.id,
      name: table.name,
      x: table.x,
      y: table.y,
      currentTopic: table.currentTopic,
      poll: {
        question: table.poll.question,
        options: table.poll.options,
        votes: [votes.filter((vote) => vote === 0).length, votes.filter((vote) => vote === 1).length],
        voted: table.poll.votes.get(userId)
      }
    };
  });
}

async function stateFor(user: User) {
  const isModerator = hasRole(user, ["moderator", "admin"]);
  return {
    currentUser: user,
    open: await isRoomOpenForSchool(user.schoolName),
    alwaysOpen,
    closedByAdmin: roomShutdown,
    message: "千葉の間",
    tables: serializeTables(user.id),
    boards: activeBoards(),
    reports: isModerator ? reports : [],
    mutedUsers: hasRole(user, ["admin"]) ? [...mutes].flatMap(([id, mute]) => {
      const mutedUser = users.get(id);
      return mutedUser && mute.until > Date.now()
        ? [{ id, nickname: mutedUser.nickname, mutedUntil: new Date(mute.until).toISOString() }]
        : [];
    }) : [],
    members: [...users.values()].map(({ id, schoolName, bandName, part, tagline, activityArea, officialInstagram, officialX, officialYouTube }) => ({
      id, schoolName, bandName, part, tagline, activityArea, officialInstagram, officialX, officialYouTube
    })),
    usersOnline: socketUsers.size,
    contactUrl: process.env.OFFICIAL_CONTACT_URL || ""
  };
}

function broadcastState(): void {
  for (const [socketId, user] of socketUsers) {
    void stateFor(user).then((state) => {
      io.to(socketId).emit("room:state", state);
    }).catch((error: unknown) => {
      console.error("Room state broadcast failed", error);
    });
  }
}

function ejectUserFromTables(userId: string): void {
  for (const [socketId, member] of socketUsers) {
    if (member.id !== userId) continue;
    const socket = io.sockets.sockets.get(socketId);
    if (!socket) continue;
    for (const room of socket.rooms) {
      if (!room.startsWith("table:")) continue;
      const tableId = room.slice("table:".length);
      socket.leave(room);
      const seats = activeSeats.get(tableId);
      seats?.delete(userId);
      io.to(room).emit("table:seats", { tableId, count: seats?.size || 0 });
    }
  }
}

app.get("/api/health", (_req, res) => res.json({ ok: true }));

app.get("/api/community", (req, res) => communityHandler(req, res));
app.post("/api/community", (req, res) => communityHandler(req, res));
app.get("/api/chat", (req, res) => chatHandler(req, res));
app.post("/api/chat", (req, res) => chatHandler(req, res));
app.get("/api/board", (req, res) => boardHandler(req, res));
app.post("/api/board", (req, res) => boardHandler(req, res));
app.get("/api/boards", (req, res) => boardHandler(req, res));
app.post("/api/boards", (req, res) => boardHandler(req, res));
app.get("/api/presence", (req, res) => presenceHandler(req, res));
app.post("/api/presence", (req, res) => presenceHandler(req, res));
app.post("/api/profile", (req, res) => profileHandler(req, res));
app.post("/api/vote", (req, res) => voteHandler(req, res));

app.post("/api/admin-room-override", (req, res) => adminRoomOverrideHandler(req, res, {
  onUpdated: () => {
    roomOverrideCache.clear();
    checkRoomLifecycle();
    broadcastState();
  }
}));
app.get("/api/room-patrol", (req, res) => roomPatrolHandler(req, res, {
  run: () => runRoomPatrol({
    emergencyClosed: () => roomShutdown,
    alwaysOpen: () => alwaysOpen
  })
}));

app.post("/api/join", (req, res) => joinHandler(req, res, {
  isRoomOpen: isRoomOpenForSchool,
  isProfileSafe: isMessageSafe,
  recordFilterDetection,
  onJoined: (user) => {
    users.set(user.id, user);
    broadcastState();
  }
}));

app.post("/api/login", (req, res) => loginHandler(req, res, {
  onLoggedIn: (user) => {
    users.set(user.id, user);
    broadcastState();
  }
}));

app.post("/api/logout", requireUser, async (req: AuthenticatedRequest, res) => {
  try {
    await revokeSupabaseSession(hash(req.authToken!));
    res.json({ ok: true });
  } catch (error) {
    console.error("Supabase logout failed", error);
    res.status(503).json({ error: "ログアウトを完了できませんでした。" });
  }
});

app.get("/api/state", requireUser, async (req: AuthenticatedRequest, res) => {
  try {
    const [profiles, activeReports, mutedProfiles, persistedTopics, persistedVotes] = await Promise.all([
      getSupabaseProfiles(),
      getSupabaseReports(),
      getSupabaseMutedProfiles(),
      getSupabaseTopics(),
      getSupabasePollVotes()
    ]);
    users.clear();
    for (const profile of profiles) users.set(profile.id, profile);
    reports.splice(0, reports.length, ...activeReports);
    mutes.clear();
    for (const mute of mutedProfiles) {
      if (mute.mutedUntil > Date.now()) mutes.set(mute.userId, { until: mute.mutedUntil, by: "" });
    }
    for (const persistedTopic of persistedTopics) {
      const table = tables.find((candidate) => candidate.id === persistedTopic.id);
      if (!table) continue;
      table.currentTopic = persistedTopic.current_topic;
      table.lastTopicAt = persistedTopic.topic_updated_at ? Date.parse(persistedTopic.topic_updated_at) : 0;
    }
    for (const table of tables) table.poll.votes.clear();
    for (const persistedVote of persistedVotes) {
      tables.find((table) => table.id === persistedVote.table_id)?.poll.votes.set(persistedVote.user_id, persistedVote.choice);
    }
    res.json(await stateFor(req.user!));
  } catch (error) {
    console.error("Supabase profile list failed", error);
    res.status(503).json({ error: "部屋の状態を取得できません。" });
  }
});

app.get("/api/advisor/invites", requireUser, async (req: AuthenticatedRequest, res) => {
  if (!hasRole(req.user!, ["admin"])) {
    res.status(403).json({ error: "顧問権限が必要です。" });
    return;
  }
  try {
    res.json({ invites: await getSupabaseInvitations() });
  } catch (error) {
    console.error("Advisor invitation list failed", error);
    res.status(503).json({ error: "招待コード一覧を取得できません。" });
  }
});

app.get("/api/advisor/school-registrations", requireUser, async (req: AuthenticatedRequest, res) => {
  if (!hasRole(req.user!, ["admin"])) {
    res.status(403).json({ error: "顧問権限が必要です。" });
    return;
  }
  try {
    res.json({ registrations: await getSupabaseSchoolRegistrations() });
  } catch (error) {
    console.error("Advisor school registration list failed", error);
    res.status(503).json({ error: "学校登録申請を取得できません。" });
  }
});

app.post("/api/advisor/school-registrations/:registrationId/approve", requireUser, async (req: AuthenticatedRequest, res) => {
  if (!hasRole(req.user!, ["admin"])) {
    res.status(403).json({ error: "顧問権限が必要です。" });
    return;
  }
  const registrationId = req.params.registrationId;
  if (typeof registrationId !== "string"
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(registrationId)) {
    res.status(400).json({ error: "申請IDを確認してください。" });
    return;
  }
  try {
    const approved = await approveSchoolRegistrationAndNotify(registrationId, req.user!.id);
    if (!approved) {
      res.status(409).json({ error: "申請は未対応ではないか、すでに処理されています。" });
      return;
    }
    res.status(200).json({
      ok: true,
      expiresAt: approved.expiresAt,
      setupUrl: approved.setupUrl,
      emailStatus: approved.emailStatus
    });
  } catch (error) {
    console.error("School registration approval email failed", error);
    res.status(503).json({
      error: "申請を処理できませんでした。メール送信失敗後の再送はできないため、運営へお問い合わせください。"
    });
  }
});

app.post("/api/advisor/school-registrations/:registrationId/reject", requireUser, async (req: AuthenticatedRequest, res) => {
  if (!hasRole(req.user!, ["admin"])) {
    res.status(403).json({ error: "顧問権限が必要です。" });
    return;
  }
  const registrationId = req.params.registrationId;
  if (typeof registrationId !== "string"
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(registrationId)) {
    res.status(400).json({ error: "申請IDを確認してください。" });
    return;
  }
  try {
    if (!await rejectSupabaseSchoolRegistration(registrationId, req.user!.id)) {
      res.status(409).json({ error: "申請は未対応ではないか、すでに処理されています。" });
      return;
    }
    res.json({ ok: true });
  } catch (error) {
    console.error("Advisor school registration rejection failed", error);
    res.status(503).json({ error: "学校登録申請を却下できませんでした。" });
  }
});

app.post("/api/advisor/invites", requireUser, async (req: AuthenticatedRequest, res) => {
  if (!hasRole(req.user!, ["admin"])) {
    res.status(403).json({ error: "顧問権限が必要です。" });
    return;
  }
  const label = typeof req.body?.label === "string" ? req.body.label.trim() : "";
  const schoolName = typeof req.body?.schoolName === "string" ? req.body.schoolName.trim() : "";
  const passphrase = typeof req.body?.passphrase === "string" ? req.body.passphrase : "";
  const role = req.body?.role === "sub_mod" ? "sub_mod" : req.body?.role === "member" ? "member" : null;
  const maxUses = req.body?.maxUses;
  const expiresAt = req.body?.expiresAt;
  const expiresAtMs = typeof expiresAt === "string" ? Date.parse(expiresAt) : Number.NaN;
  if (!label || label.length > 80 || /[\u0000-\u001f\u007f]/u.test(label)
    || !schoolName || schoolName.length > 100 || /[\u0000-\u001f\u007f]/u.test(schoolName)
    || passphrase.trim().length < 16 || passphrase.length > 256 || /[\u0000-\u001f\u007f]/u.test(passphrase)
    || !role || typeof maxUses !== "number" || !Number.isInteger(maxUses) || maxUses < 1 || maxUses > 10_000
    || !Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
    res.status(400).json({ error: "ラベル・学校名・合言葉・期限・利用回数を確認してください。" });
    return;
  }
  const code = generateInviteCode();
  const normalizedExpiry = new Date(expiresAtMs).toISOString();
  try {
    const id = await insertInvitation({
      code,
      label,
      passphraseHash: createPassphraseHash(passphrase),
      schoolName,
      role,
      maxUses,
      expiresAt: normalizedExpiry
    });
    res.status(201).json({
      code,
      invite: {
        id,
        label,
        school_name: schoolName,
        role,
        max_uses: maxUses,
        used_count: 0,
        expires_at: normalizedExpiry,
        is_active: true,
        created_at: new Date().toISOString()
      }
    });
  } catch (error) {
    console.error("Advisor invitation creation failed", error);
    res.status(503).json({ error: "招待コードを発行できませんでした。" });
  }
});

app.post("/api/advisor/invites/:inviteId/deactivate", requireUser, async (req: AuthenticatedRequest, res) => {
  if (!hasRole(req.user!, ["admin"])) {
    res.status(403).json({ error: "顧問権限が必要です。" });
    return;
  }
  const inviteId = req.params.inviteId;
  if (typeof inviteId !== "string"
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(inviteId)) {
    res.status(400).json({ error: "招待コードを確認してください。" });
    return;
  }
  try {
    if (!await deactivateSupabaseInvitation(inviteId)) {
      res.status(409).json({ error: "招待コードはすでに停止済みか、見つかりません。" });
      return;
    }
    res.json({ ok: true });
  } catch (error) {
    console.error("Advisor invitation deactivation failed", error);
    res.status(503).json({ error: "招待コードを停止できませんでした。" });
  }
});

app.get("/api/advisor/activity", requireUser, async (req: AuthenticatedRequest, res) => {
  if (!hasRole(req.user!, ["admin"])) {
    res.status(403).json({ error: "顧問権限が必要です。" });
    return;
  }
  try {
    const [activeReports, safetyEvents] = await Promise.all([
      getSupabaseReports(),
      getSupabaseSafetyEvents()
    ]);
    res.json({ reports: activeReports, safetyEvents });
  } catch (error) {
    console.error("Advisor activity list failed", error);
    res.status(503).json({ error: "通報・安全ログを取得できません。" });
  }
});

app.post("/api/tables/:tableId/vote", (req, res) => {
  req.body = { ...req.body, tableId: req.params.tableId };
  void voteHandler(req, res);
});

app.post("/api/reports", requireUser, async (req: AuthenticatedRequest, res) => {
  const targetId = typeof req.body?.userId === "string" ? req.body.userId : "";
  const messageId = typeof req.body?.messageId === "string" ? req.body.messageId : "";
  let target: User | null;
  try {
    target = await getSupabaseProfile(targetId);
  } catch (error) {
    console.error("Report target lookup failed", error);
    res.status(503).json({ error: "通報対象を確認できません。" });
    return;
  }
  const reportedMessage = tables.flatMap((table) => table.messages).find((message) => message.id === messageId);
  const table = tables.find((candidate) => candidate.messages.some((message) => message.id === messageId));
  if (!target || target.id === req.user!.id || !reportedMessage || reportedMessage.user.id !== targetId || !table) {
    res.status(400).json({ error: "通報対象を確認してください。" });
    return;
  }
  if (!await requireRoomAction(req.user!, req.authToken!, res, table, "通報対象のテーブル")) return;
  let reportId: string;
  try {
    reportId = await persistReport({
      reporter: req.user!.nickname,
      reportedNickname: target.nickname,
      reason: "発言への通報",
      reporterId: req.user!.id,
      targetUserId: target.id,
      tableId: table.id
    });
  } catch (error) {
    console.error("Supabase report insert failed", error);
    res.status(503).json({ error: "通報を記録できませんでした。" });
    return;
  }
  const report = addReport({
    id: reportId,
    reporter: req.user!.nickname,
    reportedNickname: target.nickname,
    reason: "発言への通報"
  });
  const excerpt = redactSafetyExcerpt(reportedMessage.body);
  for (const [socketId, member] of socketUsers) {
    if (hasRole(member, ["moderator", "admin"])) io.to(socketId).emit("moderation:reports", reports);
  }
  if (!await sendWebhook(`Matti 通報 #${report.id}: 運営確認が必要です。\n抜粋: ${excerpt}`)) {
    console.warn("Report was retained in the staff dashboard, but operations notification failed.");
    res.status(503).json({ error: "通報は記録されましたが、運営への通知に失敗しました。" });
    return;
  }
  res.status(201).json({ ok: true });
});

app.post("/api/moderation/mute", requireUser, async (req: AuthenticatedRequest, res) => {
  if (!hasRole(req.user!, ["moderator", "admin"])) {
    res.status(403).json({ error: "この操作には部長権限が必要です。" });
    return;
  }
  const targetId = typeof req.body?.userId === "string" ? req.body.userId : "";
  let target: User | null;
  try {
    target = await getSupabaseProfile(targetId);
  } catch (error) {
    console.error("Mute target lookup failed", error);
    res.status(503).json({ error: "ミュート対象を確認できません。" });
    return;
  }
  if (target) users.set(target.id, target);
  const messageId = typeof req.body?.messageId === "string" ? req.body.messageId : "";
  const targetMessage = tables.flatMap((table) => table.messages).find((message) => message.id === messageId);
  const table = tables.find((candidate) => candidate.messages.some((message) => message.id === messageId));
  if (!target || !canMuteTarget(req.user!, target)
    || !targetMessage || targetMessage.user.id !== targetId || !table) {
    res.status(400).json({ error: "ミュート対象を確認してください。" });
    return;
  }
  if (!await requireRoomAction(req.user!, req.authToken!, res, table, "対象発言のテーブル")) return;
  const until = Date.now() + 10 * 60 * 1000;
  try {
    await updateSupabaseMute(target.id, new Date(until));
  } catch (error) {
    console.error("Supabase mute update failed", error);
    res.status(503).json({ error: "ミュート状態を保存できませんでした。" });
    return;
  }
  mutes.set(target.id, { until, by: req.user!.id });
  ejectUserFromTables(target.id);
  io.to(`user:${target.id}`).emit("moderation:muted", { until });
  broadcastState();
  res.json({ ok: true, mutedUntil: new Date(until).toISOString() });
});

app.post("/api/admin/unmute", requireUser, async (req: AuthenticatedRequest, res) => {
  if (!hasRole(req.user!, ["admin"])) {
    res.status(403).json({ error: "運営権限が必要です。" });
    return;
  }
  const targetId = typeof req.body?.userId === "string" ? req.body.userId : "";
  try {
    const target = await getSupabaseProfile(targetId);
    if (!target) {
      res.status(404).json({ error: "ユーザーが見つかりません。" });
      return;
    }
    users.set(target.id, target);
    const activeAdmin = await validateSupabaseSession(hash(req.authToken!));
    if (activeAdmin?.id !== req.user!.id || activeAdmin.role !== "admin") {
      res.status(403).json({ error: "運営権限が必要です。" });
      return;
    }
    await updateSupabaseMute(targetId, null);
  } catch (error) {
    console.error("Supabase unmute failed", error);
    res.status(503).json({ error: "ミュート解除を保存できませんでした。" });
    return;
  }
  mutes.delete(targetId);
  io.to(`user:${targetId}`).emit("moderation:unmuted");
  broadcastState();
  res.json({ ok: true });
});

app.post("/api/school-registration", async (req, res) => {
  const application = parseSchoolRegistration(req.body);
  if (!application) {
    res.status(400).json({ error: "入力内容を確認してください。必須項目・文字数・メールアドレスをご確認ください。" });
    return;
  }
  let registrationId: string;
  try {
    registrationId = await persistSchoolRegistration(application);
  } catch (error) {
    console.error("School registration persistence failed", error);
    res.status(503).json({ error: "申請を保存できませんでした。時間をおいて再度お試しください。" });
    return;
  }
  if (!process.env.DISCORD_BOT_TOKEN || !process.env.DISCORD_CHANNEL_ID) {
    console.warn("DISCORD_BOT_TOKEN and DISCORD_CHANNEL_ID are not configured; school registration was saved without Discord notification.");
  } else if (!await forwardSchoolRegistration(application, registrationId)) {
    console.error("School registration saved but Discord notification failed.");
  }
  res.status(201).json({ ok: true });
});

app.post("/api/school-setup", (req, res) => {
  void schoolSetupHandler(req, res);
});

app.post("/api/admin/shutdown", requireUser, (req: AuthenticatedRequest, res) => {
  if (!hasRole(req.user!, ["admin"])) {
    res.status(403).json({ error: "運営権限が必要です。" });
    return;
  }
  const value = req.body?.closed === true;
  setShutdown(value);
  checkRoomLifecycle();
  broadcastState();
  res.json({ ok: true, closed: value });
});

app.post("/api/admin/always-open", requireUser, (req: AuthenticatedRequest, res) => {
  if (!hasRole(req.user!, ["admin"])) {
    res.status(403).json({ error: "運営権限が必要です。" });
    return;
  }
  const value = req.body?.alwaysOpen === true;
  setAlwaysOpen(value);
  checkRoomLifecycle();
  broadcastState();
  res.json({ ok: true, alwaysOpen: value });
});

app.post("/api/offers", requireUser, async (req: AuthenticatedRequest, res) => {
  const targetBand = typeof req.body?.bandName === "string" ? req.body.bandName.slice(0, 80) : "";
  if (!targetBand) {
    res.status(400).json({ error: "オファー先を選択してください。" });
    return;
  }
  if (!await requireRoomAction(req.user!, req.authToken!, res)) return;
  const position = tables.map((table) => getActivePosition(req.user!.id, req.authToken!, table))
    .find((candidate) => candidate !== undefined);
  if (!position) {
    res.status(403).json({ error: "テーブルの近くまで移動してから操作してください。" });
    return;
  }
  if (process.env.OFFICIAL_CONTACT_URL) {
    res.json({ ok: true, message: "公式窓口を開きます。", contactUrl: process.env.OFFICIAL_CONTACT_URL });
    return;
  }
  if (!await sendWebhook(`対バンオファー: ${req.user!.schoolName} ${req.user!.bandName || req.user!.nickname} → ${targetBand}`)) {
    res.status(503).json({ error: "公式窓口が未設定のため、オファーを送れません。" });
    return;
  }
  res.json({ ok: true, message: "オファーを運営窓口に届けました。" });
});

io.use((socket, next) => {
  const token = typeof socket.handshake.auth?.token === "string" ? socket.handshake.auth.token : undefined;
  if (!token) {
    next(new Error("認証が必要です。"));
    return;
  }
  void validateSupabaseSession(hash(token)).then(async (user) => {
    if (!user) {
      next(new Error("認証が必要です。"));
      return;
    }
    if (!await isRoomOpenForSchool(user.schoolName)) {
      next(new Error("お店は閉店中です。"));
      return;
    }
    socket.data.user = user;
    socket.data.token = token;
    users.set(user.id, user);
    next();
  }).catch((error: unknown) => {
    console.error("Socket.IO session validation failed", error);
    next(new Error("認証状態を確認できません。"));
  });
});

io.on("connection", (socket) => {
  let user = socket.data.user as User;
  const isSocketAuthorized = async (): Promise<boolean> => {
    try {
      const currentUser = await validateSupabaseSession(hash(socket.data.token));
      if (currentUser?.id === user.id) {
        user = currentUser;
        socket.data.user = currentUser;
        socketUsers.set(socket.id, currentUser);
        users.set(currentUser.id, currentUser);
        return true;
      }
    } catch (error) {
      console.error("Socket.IO authorization check failed", error);
    }
    socket.emit("chat:error", { message: "入室認証が切れました。もう一度入室してください。" });
    socket.disconnect(true);
    return false;
  };
  const canUseRoom = async (target?: { x: number; y: number }): Promise<boolean> => {
    if (!await isRoomOpenForSchool(user.schoolName)) {
      socket.emit("chat:error", { message: "お店は閉店中です。" });
      return false;
    }
    try {
      if (await isMuted(user.id)) {
        socket.emit("chat:error", { message: "現在ミュート中のため、この操作はできません。" });
        return false;
      }
    } catch (error) {
      console.error("Socket.IO mute check failed", error);
      socket.emit("chat:error", { message: "ミュート状態を確認できません。" });
      return false;
    }
    const position = playerPositions.get(socket.id);
    if (!position || (target && !isNearPoint(position, target))) {
      socket.emit("chat:error", { message: "テーブルの近くまで歩いてから参加してね。" });
      return false;
    }
    return true;
  };
  socketUsers.set(socket.id, user);
  playerPositions.set(socket.id, { x: 48, y: 59 });
  lastMoveAt.set(socket.id, Date.now());
  socket.join(`user:${user.id}`);
  const toAvatar = (socketId: string, member: User) => ({
    id: member.id,
    nickname: member.nickname,
    part: member.part,
    avatarColor: member.avatarColor,
    avatarId: member.avatarId,
    ...(playerPositions.get(socketId) || { x: 48, y: 59 }),
    direction: "down" as const,
    movingUntil: 0,
    sittingTableId: [...activeSeats].find(([, seated]) => seated.has(member.id))?.[0] || null,
  });
  socket.emit("players:state", [...socketUsers].map(([socketId, member]) => toAvatar(socketId, member)));
  socket.broadcast.emit("player:joined", toAvatar(socket.id, user));
  io.emit("presence", { count: socketUsers.size });

  socket.on("player:move", async (input: unknown) => {
    if (!await isRoomOpenForSchool(user.schoolName)) return;
    const direction = input as { x?: unknown; y?: unknown } | null;
    if (!direction || typeof direction.x !== "number" || typeof direction.y !== "number"
      || !Number.isFinite(direction.x) || !Number.isFinite(direction.y)
      || Math.abs(direction.x) > 1 || Math.abs(direction.y) > 1) return;
    const now = Date.now();
    const elapsed = Math.min(now - (lastMoveAt.get(socket.id) || now), 100);
    if (elapsed < 45) return;
    lastMoveAt.set(socket.id, now);
    const previous = playerPositions.get(socket.id) || { x: 48, y: 59 };
    const position = moveRoomPosition(previous, {
      x: direction.x * elapsed * 0.02,
      y: direction.y * elapsed * 0.02
    }, tables);
    if (position.x === previous.x && position.y === previous.y) return;
    playerPositions.set(socket.id, position);
    socket.emit("player:position", position);
    const facing = Math.abs(direction.x) > Math.abs(direction.y)
      ? direction.x < 0 ? "left" : "right"
      : direction.y < 0 ? "up" : "down";
    socket.broadcast.emit("player:moved", { id: user.id, ...position, direction: facing });
    for (const room of socket.rooms) {
      if (!room.startsWith("table:")) continue;
      const table = tables.find((candidate) => `table:${candidate.id}` === room);
      if (table && Math.hypot((table.x - position.x) * 1.1, table.y - position.y) >= 16) {
        socket.leave(room);
        const seats = activeSeats.get(table.id);
        if (seats?.delete(user.id)) socket.broadcast.emit("player:sit", { id: user.id, tableId: null });
        io.to(room).emit("table:seats", { tableId: table.id, count: seats?.size || 0 });
      }
    }
  });

  socket.on("table:join", async (tableId: unknown) => {
    if (!await isSocketAuthorized()) return;
    if (typeof tableId !== "string" || !tables.some((table) => table.id === tableId)) return;
    const table = tables.find((candidate) => candidate.id === tableId)!;
    if (!await canUseRoom(table)) return;
    for (const room of socket.rooms) {
      if (!room.startsWith("table:")) continue;
      socket.leave(room);
      const previousTableId = room.slice("table:".length);
      const seats = activeSeats.get(previousTableId);
      if (seats?.delete(user.id)) {
        io.to(room).emit("table:seats", { tableId: previousTableId, count: seats.size });
        socket.broadcast.emit("player:sit", { id: user.id, tableId: null });
      }
    }
    socket.join(`table:${tableId}`);
    socket.emit("table:history", table.messages.slice(-50));
  });

  socket.on("table:leave", () => {
    for (const room of socket.rooms) {
      if (!room.startsWith("table:")) continue;
      socket.leave(room);
      const tableId = room.slice("table:".length);
      const table = tables.find((candidate) => candidate.id === tableId);
      const seats = activeSeats.get(tableId);
      if (seats?.delete(user.id)) {
        const seatPosition = playerPositions.get(socket.id);
        if (table && seatPosition) {
          const exitPosition = getTableExitPosition(seatPosition, table, tables);
          playerPositions.set(socket.id, exitPosition);
          socket.broadcast.emit("player:moved", {
            id: user.id,
            ...exitPosition,
            direction: Math.abs((exitPosition.x - seatPosition.x) * 1.1) > Math.abs(exitPosition.y - seatPosition.y)
              ? exitPosition.x < seatPosition.x ? "left" : "right"
              : exitPosition.y < seatPosition.y ? "up" : "down"
          });
        }
        io.to(room).emit("table:seats", { tableId, count: seats.size });
        socket.broadcast.emit("player:sit", { id: user.id, tableId: null });
      }
    }
  });

  socket.on("table:sit", async (tableId: unknown, sitting: unknown) => {
    if (!await isSocketAuthorized()) return;
    if (typeof tableId !== "string" || !tables.some((table) => table.id === tableId)
      || !socket.rooms.has(`table:${tableId}`)) return;
    const table = tables.find((candidate) => candidate.id === tableId)!;
    const position = playerPositions.get(socket.id);
    if (!position || !isNearPoint(position, table)) return;
    if (sitting !== true) {
      const seats = activeSeats.get(tableId);
      if (seats?.delete(user.id)) {
        const exitPosition = getTableExitPosition(position, table, tables);
        playerPositions.set(socket.id, exitPosition);
        socket.broadcast.emit("player:moved", {
          id: user.id,
          ...exitPosition,
          direction: Math.abs((exitPosition.x - position.x) * 1.1) > Math.abs(exitPosition.y - position.y)
            ? exitPosition.x < position.x ? "left" : "right"
            : exitPosition.y < position.y ? "up" : "down"
        });
        socket.to(`table:${tableId}`).emit("table:seats", { tableId, count: seats.size });
        socket.broadcast.emit("player:sit", { id: user.id, tableId: null });
      }
      return;
    }
    if (!await canUseRoom(table)) return;
    const seats = activeSeats.get(tableId) || new Set<string>();
    if (seats.has(user.id) || seats.size < 6) {
      seats.add(user.id);
      activeSeats.set(tableId, seats);
      const seatPosition = getTableSeatPosition(position, table);
      playerPositions.set(socket.id, seatPosition);
      socket.emit("player:position", seatPosition);
      socket.broadcast.emit("player:moved", {
        id: user.id,
        ...seatPosition,
        direction: seatPosition.x < table.x ? "right" : "left"
      });
      socket.join(`table:${tableId}`);
      socket.to(`table:${tableId}`).emit("table:seats", { tableId, count: seats.size });
      socket.broadcast.emit("player:sit", { id: user.id, tableId });
    } else {
      socket.emit("table:full", { tableId, message: "このテーブルの椅子は満席です。立ち見で参加できます。" });
    }
  });

  socket.on("chat:send", async (input: unknown) => {
    if (!await isSocketAuthorized()) return;
    if (!await isRoomOpenForSchool(user.schoolName)) {
      socket.emit("chat:error", { message: "お店は閉店中です。" });
      return;
    }
    const entry = input as { tableId?: unknown; body?: unknown } | null;
    if (!entry || typeof entry.tableId !== "string" || typeof entry.body !== "string") return;
    const table = tables.find((candidate) => candidate.id === entry.tableId);
    const body = entry.body.trim();
    const position = playerPositions.get(socket.id) || { x: 48, y: 59 };
    if (!table || !socket.rooms.has(`table:${table.id}`)
      || !isNearPoint(position, table)
      || body.length < 1 || body.length > 300) return;
    if (!await canUseRoom(table)) return;
    let messageSafe: boolean;
    try {
      messageSafe = await isMessageSafe(body);
    } catch (error) {
      console.error("Chat safety check failed", error);
      socket.emit("chat:error", { message: "安全確認を完了できませんでした。時間をおいて再度お試しください。" });
      return;
    }
    if (!messageSafe) {
      socket.emit("chat:error", { message: "安全フィルターにより送信できませんでした。" });
      await recordFilterDetection(table.name, body);
      return;
    }
    if (!await isSocketAuthorized()) return;
    if (!await isRoomOpenForSchool(user.schoolName)) {
      socket.emit("chat:error", { message: "お店は閉店中です。" });
      return;
    }
    if (!await canUseRoom(table)) return;
    const currentPosition = playerPositions.get(socket.id);
    if (!socket.rooms.has(`table:${table.id}`) || !currentPosition || !isNearPoint(currentPosition, table)) {
      socket.emit("chat:error", { message: "テーブルの近くまで歩いてから参加してね。" });
      return;
    }
    const message = {
      id: crypto.randomUUID(),
      tableId: table.id,
      user: { id: user.id, nickname: user.nickname, avatarColor: user.avatarColor, part: user.part },
      body,
      createdAt: new Date().toISOString()
    };
    table.messages.push(message);
    if (table.messages.length > 150) table.messages.shift();
    table.messagesSinceTopic++;
    io.to(`table:${table.id}`).emit("chat:message", message);

    if (table.messagesSinceTopic >= 5 && Date.now() - table.lastTopicAt >= 60_000) {
      table.messagesSinceTopic = 0;
      table.lastTopicAt = Date.now();
      const currentEpoch = chatEpoch;
      try {
        const topic = await makeConversationSummary(table.messages.slice(-10).map((message) => message.body));
        if (topic && currentEpoch === chatEpoch && await isRoomOpenForSchool(user.schoolName)) {
          table.currentTopic = topic;
          try {
            await updateSupabaseTopic(table.id, topic);
          } catch (error) {
            console.error("Supabase table topic update failed", error);
          }
          io.emit("room:topic", { tableId: table.id, currentTopic: topic });
        }
      } catch (error) {
        console.error("Topic generation failed", error);
      }
    }
  });

  socket.on("disconnect", () => {
    socketUsers.delete(socket.id);
    playerPositions.delete(socket.id);
    lastMoveAt.delete(socket.id);
    socket.broadcast.emit("player:left", { id: user.id });
    for (const [tableId, seats] of activeSeats) {
      if (seats.delete(user.id)) {
        io.emit("table:seats", { tableId, count: seats.size });
        io.emit("player:sit", { id: user.id, tableId: null });
      }
    }
    io.emit("presence", { count: socketUsers.size });
  });
});

async function runPatrol(): Promise<void> {
  const currentEpoch = chatEpoch;
  const cutoff = Date.now() - 15 * 60 * 1000;
  const recent = tables.flatMap((table) => table.messages)
    .filter((message) => Date.parse(message.createdAt) >= cutoff)
    .map((message) => `[${message.tableId}] ${message.body}`)
    .join("\n");
  if (!recent) return;
  try {
    const summary = await makePatrolSummary(safetySummaryPrompt(recent));
    const warning = /\b(?:WARN|ALERT)\b/iu.test(summary);
    if (currentEpoch !== chatEpoch && !warning) return;
    let excerpts = "";
    if (warning) {
      const safeExcerpt = recent.split("\n").slice(-3).map((line) => redactSafetyExcerpt(line)).join("\n").slice(0, 120);
      excerpts = `\n関連ログ抜粋:\n${safeExcerpt}`;
      try {
        await recordSupabaseSafetyEvent({
          event_type: "ai_warning",
          table_id: "複数テーブル",
          excerpt: safeExcerpt || "運営確認が必要な状況"
        });
      } catch (error) {
        console.error("AI warning event could not be persisted", error);
      }
    }
    await sendWebhook(`Matti 15分安全サマリー\n${summary}${excerpts}`);
  } catch (error) {
    console.error("Safety patrol failed", error);
    await sendWebhook("Matti 15分安全サマリーを生成できませんでした。運営による確認をお願いします。");
  }
}

setInterval(() => void runPatrol(), 15 * 60 * 1000).unref();
if (process.env.DISCORD_WEBHOOK_URL) {
  setInterval(() => {
    void runRoomPatrol({
      emergencyClosed: () => roomShutdown,
      alwaysOpen: () => alwaysOpen
    }).catch((error: unknown) => {
      console.error("Scheduled room patrol failed", error);
    });
  }, 60 * 1000).unref();
} else {
  console.warn("DISCORD_WEBHOOK_URL is not configured; scheduled room patrol is disabled.");
}
setInterval(checkRoomLifecycle, 15 * 1000).unref();

if (process.env.NODE_ENV === "production") {
  const clientBuild = resolve(dirname(fileURLToPath(import.meta.url)), "../dist");
  app.use(express.static(clientBuild));
  app.get("*", (_req, res) => res.sendFile(resolve(clientBuild, "index.html")));
}

if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
  await clearSupabaseDailyChatState();
}

httpServer.listen(port, "0.0.0.0", () => {
  console.log(`Matti server listening on http://localhost:${port}`);
});

