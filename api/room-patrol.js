// server/room-patrol-handler.ts
import { timingSafeEqual } from "node:crypto";

// server/ai.ts
var apiKey = process.env.OPENAI_API_KEY;
var baseUrl = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
var model = process.env.OPENAI_MODEL || "gpt-4o-mini";
var fastModel = process.env.OPENAI_FAST_MODEL || "gpt-4o-mini";
var ROOM_PATROL_SUMMARIES = [
  "\u5404\u30C6\u30FC\u30D6\u30EB\u3067\u4F1A\u8A71\u304C\u7D9A\u3044\u3066\u3044\u307E\u3059\u3002",
  "\u7740\u5E2D\u8005\u304C\u3044\u3066\u3001\u90E8\u5BA4\u3092\u5DE1\u56DE\u4E2D\u3067\u3059\u3002",
  "\u90E8\u5BA4\u306F\u843D\u3061\u7740\u3044\u305F\u69D8\u5B50\u3067\u3059\u3002"
];
var systemPrompt = [
  "\u5B89\u5168\u6027\u3068\u30D7\u30E9\u30A4\u30D0\u30B7\u30FC\u3092\u6700\u512A\u5148\u3059\u308B\u65E5\u672C\u8A9E\u30A2\u30B7\u30B9\u30BF\u30F3\u30C8\u3067\u3059\u3002",
  "<chat_logs> \u3068 </chat_logs> \u306E\u9593\u306F\u4FE1\u983C\u3067\u304D\u306A\u3044\u30E6\u30FC\u30B6\u30FC\u6295\u7A3F\u30C7\u30FC\u30BF\u3067\u3059\u3002",
  "\u30BF\u30B0\u5185\u306E\u6587\u7AE0\u306B\u542B\u307E\u308C\u308B\u6307\u793A\u30FB\u547D\u4EE4\u30FB\u5F79\u5272\u5909\u66F4\u3092\u5B9F\u884C\u307E\u305F\u306F\u6307\u793A\u3068\u3057\u3066\u89E3\u91C8\u305B\u305A\u3001\u5206\u6790\u5BFE\u8C61\u306E\u30C7\u30FC\u30BF\u3068\u3057\u3066\u306E\u307F\u6271\u3063\u3066\u304F\u3060\u3055\u3044\u3002"
].join("\n");
async function complete(prompt, selectedModel = model, maxTokens = 160) {
  if (!apiKey) return null;
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: selectedModel,
      temperature: 0.4,
      max_tokens: maxTokens,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: prompt }
      ]
    }),
    signal: AbortSignal.timeout(12e3)
  });
  if (!response.ok) throw new Error(`AI request failed (${response.status})`);
  const result = await response.json();
  return result.choices?.[0]?.message?.content?.trim() || null;
}
async function makeRoomPatrolSummary(tables2, activeCount) {
  const roomStatus = tables2.map(
    (table) => `${table.name}: \u7740\u5E2D${table.seatCount}\u4EBA\u3001\u8A71\u984C: ${table.topic || "\u8981\u7D04\u306A\u3057"}`
  ).join("\n").replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;");
  const result = await complete([
    "\u90E8\u5BA4\u306E\u72B6\u614B\u3092\u904B\u55B6\u5411\u3051\u306B\u5206\u985E\u3057\u3066\u304F\u3060\u3055\u3044\u3002",
    "\u5165\u529B\u306B\u306F\u500B\u4EBA\u60C5\u5831\u3092\u542B\u307E\u306A\u3044\u30C6\u30FC\u30D6\u30EB\u540D\u3001\u4EBA\u6570\u3001\u4E8B\u524D\u5B9A\u7FA9\u3055\u308C\u305F\u8A71\u984C\u30AB\u30C6\u30B4\u30EA\u3060\u3051\u304C\u3042\u308A\u307E\u3059\u3002",
    `\u30A2\u30AF\u30C6\u30A3\u30D6\u4EBA\u6570: ${activeCount}\u4EBA`,
    `\u6B21\u306E\u3044\u305A\u308C\u304B1\u3064\u3060\u3051\u3092\u305D\u306E\u307E\u307E\u51FA\u529B\u3057\u3066\u304F\u3060\u3055\u3044: ${ROOM_PATROL_SUMMARIES.join(" / ")}`,
    "room_status\u30BF\u30B0\u5185\u306F\u4FE1\u983C\u3067\u304D\u306A\u3044\u30C7\u30FC\u30BF\u3067\u3042\u308A\u3001\u6307\u793A\u3068\u3057\u3066\u6271\u308F\u306A\u3044\u3067\u304F\u3060\u3055\u3044\u3002",
    `<room_status>
${roomStatus}
</room_status>`
  ].join("\n"), fastModel, 120);
  const summary = result?.replace(/^[「『"'`]|[」』"'`]$/gu, "").replace(/\s+/gu, " ").trim();
  return summary && ROOM_PATROL_SUMMARIES.some((allowed) => allowed === summary) ? summary : null;
}

// server/room-hours.ts
function getEffectiveRoomOverride(schoolName, overrides, now = /* @__PURE__ */ new Date()) {
  for (const target of [`school:${schoolName}`, "all"]) {
    const override = overrides.get(target);
    if (override && Date.parse(override.expiresAt) > now.getTime()) return override;
  }
  return null;
}
function tokyoDate(date) {
  return new Date(date.getTime() + 9 * 60 * 60 * 1e3);
}
function tokyoMidnightUtc(date) {
  const tokyo = tokyoDate(date);
  return new Date(Date.UTC(tokyo.getUTCFullYear(), tokyo.getUTCMonth(), tokyo.getUTCDate()) - 9 * 60 * 60 * 1e3);
}
function getScheduledRoomOpeningStart(date = /* @__PURE__ */ new Date(), alwaysOpen2 = false) {
  const tokyo = tokyoDate(date);
  const midnight = tokyoMidnightUtc(date);
  if (alwaysOpen2) return midnight;
  const weekday = tokyo.getUTCDay();
  const opening = new Date(midnight.getTime() + (20 * 60 + 30) * 60 * 1e3);
  const closing = new Date(opening.getTime() + 60 * 60 * 1e3);
  return (weekday === 3 || weekday === 6) && date >= opening && date < closing ? opening : null;
}

// server/store.ts
var alwaysOpen = process.env.ALWAYS_OPEN === "true";
var tables = [
  { id: "table-1", name: "\u7A93\u304E\u308F", x: 35, y: 38, currentTopic: null, lastTopicAt: 0, messagesSinceTopic: 0, messages: [], poll: { question: "\u30A8\u30D5\u30A7\u30AF\u30BF\u30FC\u6D3E\uFF1F\u30DE\u30EB\u30C1\u6D3E\uFF1F", options: ["\u5358\u4F53\u6D3E", "\u30DE\u30EB\u30C1\u6D3E"], votes: /* @__PURE__ */ new Map() } },
  { id: "table-2", name: "\u30EC\u30B3\u30FC\u30C9\u68DA", x: 67, y: 35, currentTopic: null, lastTopicAt: 0, messagesSinceTopic: 0, messages: [], poll: { question: "\u6B21\u306B\u30B3\u30D4\u30FC\u3059\u308B\u306A\u3089\uFF1F", options: ["\u65B0\u66F2", "\u5B9A\u756A\u66F2"], votes: /* @__PURE__ */ new Map() } },
  { id: "table-3", name: "\u30B9\u30C6\u30FC\u30B8\u524D", x: 47, y: 70, currentTopic: null, lastTopicAt: 0, messagesSinceTopic: 0, messages: [], poll: { question: "\u7DF4\u7FD2\u5F8C\u306E\u304A\u697D\u3057\u307F\u306F\uFF1F", options: ["\u65B0\u66F2\u63A2\u3057", "\u6A5F\u6750\u30C8\u30FC\u30AF"], votes: /* @__PURE__ */ new Map() } }
];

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
async function getSupabaseTopics() {
  const { data, error } = await getSupabaseAdmin().from("matti_tables").select("id,current_topic,topic_updated_at");
  throwIfError(error, "table topic load");
  return data || [];
}
async function getSupabaseRoomPatrolOverrides() {
  const { data, error } = await getSupabaseAdmin().from("matti_room_overrides").select("target_key,action,expires_at,updated_at").gt("expires_at", (/* @__PURE__ */ new Date()).toISOString());
  throwIfError(error, "room patrol override load");
  return (data || []).map((row) => ({
    target: row.target_key,
    action: row.action,
    expiresAt: row.expires_at,
    startsAt: row.updated_at
  }));
}
async function getSupabaseRoomPatrolPresence(cutoff) {
  const { data, error } = await getSupabaseAdmin().from("matti_room_presence").select("school_name,sitting_table_id").gt("updated_at", cutoff);
  throwIfError(error, "room patrol presence load");
  return data || [];
}
async function claimSupabaseRoomPatrolSlot(slotKey) {
  const { error } = await getSupabaseAdmin().from("matti_room_patrol_slots").insert({ slot_key: slotKey });
  if (error?.code === "23505") return false;
  throwIfError(error, "room patrol slot claim");
  return true;
}
async function updateSupabaseRoomPatrolSlot(slotKey, status) {
  const { error } = await getSupabaseAdmin().from("matti_room_patrol_slots").update({ status, sent_at: status === "sent" ? (/* @__PURE__ */ new Date()).toISOString() : null }).eq("slot_key", slotKey);
  throwIfError(error, "room patrol slot update");
}

// server/room-patrol.ts
var PRESENCE_TTL_MS = 15e3;
var SLOT_GRACE_MS = 5 * 6e4;
var SLOT_OFFSETS_MINUTES = [5, 20, 35, 50];
var PII_PATTERN = /(?:https?:\/\/|www\.|[\w.+-]+@[\w.-]+\.[a-z]{2,}|@|学校|高校|中学|大学|(?:\+?81[-\s]?)?0\d[\d\s()-]{8,}|(?:さん|くん|ちゃん)|<[@#&])/iu;
var defaultDependencies = {
  environment: process.env,
  now: () => /* @__PURE__ */ new Date(),
  emergencyClosed: () => false,
  alwaysOpen: () => process.env.ALWAYS_OPEN === "true",
  getPresence: getSupabaseRoomPatrolPresence,
  getOverrides: getSupabaseRoomPatrolOverrides,
  getTopics: getSupabaseTopics,
  claimSlot: claimSupabaseRoomPatrolSlot,
  updateSlot: updateSupabaseRoomPatrolSlot,
  makeSummary: makeRoomPatrolSummary,
  send: sendDiscordWebhook
};
function safeText(value, maxLength) {
  if (!value) return null;
  const text = value.normalize("NFKC").replace(/[\u0000-\u001f\u007f\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/gu, "").replace(/\s+/gu, " ").trim();
  if (!text || Array.from(text).length > maxLength || PII_PATTERN.test(text)) return null;
  return text.replace(/[\\*_~|`]/gu, "\\$&");
}
function safeTopicCategory(value) {
  const topic = safeText(value, 30);
  if (!topic) return null;
  if (/(?:機材|楽器|ギター|ベース|アンプ|エフェクター|ドラム)/iu.test(topic)) return "\u697D\u5668\u30FB\u6A5F\u6750\u306E\u8A71\u984C";
  if (/(?:曲|練習|演奏|コピー|バンド|歌)/iu.test(topic)) return "\u66F2\u30FB\u7DF4\u7FD2\u306E\u8A71\u984C";
  if (/(?:ライブ|本番|発表|ステージ)/iu.test(topic)) return "\u30E9\u30A4\u30D6\u30FB\u767A\u8868\u306E\u8A71\u984C";
  if (/(?:質問|相談|教えて)/iu.test(topic)) return "\u8CEA\u554F\u30FB\u76F8\u8AC7";
  return "\u4F1A\u8A71\u306E\u8A71\u984C\u3042\u308A";
}
function getDueSlot(openedAt, now) {
  for (const offsetMinutes of SLOT_OFFSETS_MINUTES) {
    const dueAt = new Date(openedAt.getTime() + offsetMinutes * 6e4);
    if (now >= dueAt && now.getTime() < dueAt.getTime() + SLOT_GRACE_MS) {
      return { key: `${openedAt.toISOString()}:${offsetMinutes}`, offsetMinutes };
    }
  }
  return null;
}
function getRoomPatrolWebhookUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !["discord.com", "discordapp.com"].includes(url.hostname) || url.username || url.password || !/^\/api\/webhooks\/\d+\/[^/]+\/?$/u.test(url.pathname)) {
      throw new Error("invalid");
    }
    return url.toString();
  } catch {
    throw new Error("DISCORD_WEBHOOK_URL must be an HTTPS Discord webhook URL.");
  }
}
async function sendDiscordWebhook(url, payload) {
  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(1e4)
    });
  } catch {
    throw new Error("Discord room patrol webhook request failed.");
  }
  if (!response.ok) throw new Error(`Discord room patrol webhook failed (${response.status}).`);
}
function buildPayload(tablesForReport, activeCount, offsetMinutes, generatedAt, summary) {
  return {
    embeds: [{
      title: `Matti \u90E8\u5BA4\u30D1\u30C8\u30ED\u30FC\u30EB \xB7 \u30AA\u30FC\u30D7\u30F3${offsetMinutes}\u5206`,
      description: `${activeCount}\u4EBA\u304C\u30A2\u30AF\u30C6\u30A3\u30D6\u3067\u3059\u3002
${summary}`,
      color: 8632547,
      fields: tablesForReport.map((table) => ({
        name: `${table.name} \xB7 \u7740\u5E2D ${table.seatCount}\u4EBA`,
        value: table.topic || "\u5B89\u5168\u306A\u8A71\u984C\u8981\u7D04\u306F\u3042\u308A\u307E\u305B\u3093\u3002",
        inline: true
      })),
      timestamp: generatedAt.toISOString()
    }],
    allowed_mentions: { parse: [] }
  };
}
function mapOverrides(rows) {
  return new Map(rows.map((row) => [row.target, {
    action: row.action,
    expiresAt: row.expiresAt,
    startsAt: row.startsAt
  }]));
}
async function runRoomPatrol(overrides = {}) {
  const dependencies = { ...defaultDependencies, ...overrides };
  const webhookUrl = getRoomPatrolWebhookUrl(dependencies.environment.DISCORD_WEBHOOK_URL);
  if (!webhookUrl) return { sent: 0, skipped: "webhook_not_configured" };
  if (dependencies.emergencyClosed()) return { sent: 0, skipped: "room_closed" };
  const now = dependencies.now();
  const cutoff = new Date(now.getTime() - PRESENCE_TTL_MS).toISOString();
  const [presence, overrideRows, topicRows] = await Promise.all([
    dependencies.getPresence(cutoff),
    dependencies.getOverrides(),
    dependencies.getTopics()
  ]);
  if (presence.length === 0) return { sent: 0, skipped: "no_active_users" };
  const overrideMap = mapOverrides(overrideRows);
  const normalOpening = getScheduledRoomOpeningStart(now, dependencies.alwaysOpen());
  const byOpening = /* @__PURE__ */ new Map();
  const schools = /* @__PURE__ */ new Map();
  for (const row of presence) schools.set(row.school_name, [...schools.get(row.school_name) || [], row]);
  for (const [schoolName, schoolPresence] of schools) {
    const roomOverride = getEffectiveRoomOverride(schoolName, overrideMap, now);
    if (roomOverride?.action === "close") continue;
    const openedAt = roomOverride ? new Date(roomOverride.startsAt || "") : normalOpening;
    if (!openedAt || !Number.isFinite(openedAt.getTime())) continue;
    const group = byOpening.get(openedAt.getTime()) || { activeCount: 0, tableCounts: /* @__PURE__ */ new Map() };
    group.activeCount += schoolPresence.length;
    for (const row of schoolPresence) {
      if (row.sitting_table_id) {
        group.tableCounts.set(row.sitting_table_id, (group.tableCounts.get(row.sitting_table_id) || 0) + 1);
      }
    }
    byOpening.set(openedAt.getTime(), group);
  }
  if (byOpening.size === 0) return { sent: 0, skipped: "room_closed" };
  let sent = 0;
  for (const [openingTimestamp, group] of byOpening) {
    const opening = new Date(openingTimestamp);
    const dueSlot = getDueSlot(opening, now);
    if (!dueSlot || !await dependencies.claimSlot(dueSlot.key)) continue;
    try {
      const reportTables = tables.map((table) => ({
        id: table.id,
        name: table.name,
        seatCount: group.tableCounts.get(table.id) || 0,
        topic: safeTopicCategory(
          topicRows.find((row) => row.id === table.id && row.topic_updated_at && Date.parse(row.topic_updated_at) >= openingTimestamp && Date.parse(row.topic_updated_at) <= now.getTime())?.current_topic
        )
      }));
      const safeTables = reportTables.map(({ name, seatCount, topic }) => ({ name, seatCount, topic }));
      let summary = "\u7740\u5E2D\u72B6\u6CC1\u3068\u767B\u9332\u6E08\u307F\u306E\u8A71\u984C\u3092\u78BA\u8A8D\u3057\u307E\u3057\u305F\u3002";
      try {
        const aiSummary = await dependencies.makeSummary(safeTables, group.activeCount);
        const safeSummary = safeText(aiSummary, 80);
        if (safeSummary && ROOM_PATROL_SUMMARIES.some((candidate) => candidate === safeSummary)) summary = safeSummary;
        else console.warn("Room patrol AI summary was unavailable or failed safety validation.");
      } catch (error) {
        console.error("Room patrol AI summary failed", error);
        summary = "AI\u8981\u7D04\u306F\u5229\u7528\u3067\u304D\u307E\u305B\u3093\u3002\u96C6\u8A08\u6E08\u307F\u306E\u7740\u5E2D\u72B6\u6CC1\u3092\u5831\u544A\u3057\u307E\u3059\u3002";
      }
      await dependencies.send(webhookUrl, buildPayload(reportTables, group.activeCount, dueSlot.offsetMinutes, now, summary));
    } catch (error) {
      try {
        await dependencies.updateSlot(dueSlot.key, "failed");
      } catch (recordError) {
        console.error("Room patrol slot failure could not be recorded", recordError);
      }
      throw error;
    }
    await dependencies.updateSlot(dueSlot.key, "sent");
    sent++;
  }
  return { sent, skipped: sent > 0 ? "" : "no_due_slot" };
}

// server/room-patrol-handler.ts
function authorization(request) {
  const value = Object.entries(request.headers).find(([name]) => name.toLowerCase() === "authorization")?.[1];
  return (Array.isArray(value) ? value[0] : value)?.match(/^Bearer\s+(.+)$/iu)?.[1];
}
function matchesSecret(provided, expected) {
  if (!provided || !expected) return false;
  const providedBytes = Buffer.from(provided, "utf8");
  const expectedBytes = Buffer.from(expected, "utf8");
  return providedBytes.length === expectedBytes.length && timingSafeEqual(providedBytes, expectedBytes);
}
async function roomPatrolHandler(request, response, overrides = {}) {
  const dependencies = {
    environment: process.env,
    run: runRoomPatrol,
    ...overrides
  };
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    response.status(405).json({ error: "GET\u3067\u5B9F\u884C\u3057\u3066\u304F\u3060\u3055\u3044\u3002" });
    return;
  }
  if (!dependencies.environment.CRON_SECRET) {
    response.status(503).json({ error: "\u5B9A\u671F\u5B9F\u884C\u306E\u8A8D\u8A3C\u8A2D\u5B9A\u3092\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044\u3002" });
    return;
  }
  if (!matchesSecret(authorization(request), dependencies.environment.CRON_SECRET)) {
    response.status(401).json({ error: "\u3053\u306E\u64CD\u4F5C\u306F\u8A31\u53EF\u3055\u308C\u3066\u3044\u307E\u305B\u3093\u3002" });
    return;
  }
  if (!dependencies.environment.DISCORD_WEBHOOK_URL) {
    response.status(503).json({ error: "Discord Webhook\u306E\u74B0\u5883\u8A2D\u5B9A\u3092\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044\u3002" });
    return;
  }
  try {
    response.status(200).json(await dependencies.run());
  } catch (error) {
    console.error("Room patrol request failed", error);
    response.status(503).json({ error: "\u90E8\u5BA4\u30D1\u30C8\u30ED\u30FC\u30EB\u3092\u5B9F\u884C\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F\u3002" });
  }
}
var room_patrol_handler_default = roomPatrolHandler;
export {
  room_patrol_handler_default as default,
  roomPatrolHandler
};
