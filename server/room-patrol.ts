import { makeRoomPatrolSummary, ROOM_PATROL_SUMMARIES } from "./ai.ts";
import { getEffectiveRoomOverride, isWithinRoomHours, type RoomOverride } from "./room-hours.ts";
import { tables } from "./store.ts";
import {
  claimSupabaseRoomPatrolInterval,
  getSupabaseRoomPatrolOverrides,
  getSupabaseRoomPatrolPresence,
  getSupabaseTopics,
  isSupabaseRoomPatrolIntervalDue,
  updateSupabaseRoomPatrolInterval,
  type RoomPatrolOverrideRow,
  type RoomPatrolPresenceRow
} from "./supabase.ts";

const PRESENCE_TTL_MS = 15_000;
const TOPIC_TTL_MS = 60 * 60_000;
const PII_PATTERN = /(?:https?:\/\/|www\.|[\w.+-]+@[\w.-]+\.[a-z]{2,}|@|学校|高校|中学|大学|(?:\+?81[-\s]?)?0\d[\d\s()-]{8,}|(?:さん|くん|ちゃん)|<[@#&])/iu;

interface PatrolTable {
  id: string;
  name: string;
  seatCount: number;
  topic: string | null;
}

interface PatrolEmbed {
  title: string;
  description: string;
  color: number;
  fields: Array<{ name: string; value: string; inline: boolean }>;
  timestamp: string;
}

interface PatrolWebhookPayload {
  embeds: PatrolEmbed[];
  allowed_mentions: { parse: [] };
}

export interface RoomPatrolDependencies {
  environment: NodeJS.ProcessEnv;
  now: () => Date;
  emergencyClosed: () => boolean;
  alwaysOpen: () => boolean;
  getPresence: (cutoff: string) => Promise<RoomPatrolPresenceRow[]>;
  getOverrides: () => Promise<RoomPatrolOverrideRow[]>;
  getTopics: typeof getSupabaseTopics;
  intervalDue: typeof isSupabaseRoomPatrolIntervalDue;
  claimInterval: typeof claimSupabaseRoomPatrolInterval;
  updateInterval: typeof updateSupabaseRoomPatrolInterval;
  makeSummary: typeof makeRoomPatrolSummary;
  send: (url: string, payload: PatrolWebhookPayload) => Promise<void>;
}

const defaultDependencies: RoomPatrolDependencies = {
  environment: process.env,
  now: () => new Date(),
  emergencyClosed: () => false,
  alwaysOpen: () => process.env.ALWAYS_OPEN === "true",
  getPresence: getSupabaseRoomPatrolPresence,
  getOverrides: getSupabaseRoomPatrolOverrides,
  getTopics: getSupabaseTopics,
  intervalDue: isSupabaseRoomPatrolIntervalDue,
  claimInterval: claimSupabaseRoomPatrolInterval,
  updateInterval: updateSupabaseRoomPatrolInterval,
  makeSummary: makeRoomPatrolSummary,
  send: sendDiscordWebhook
};

function safeText(value: string | null | undefined, maxLength: number): string | null {
  if (!value) return null;
  const text = value.normalize("NFKC").replace(/[\u0000-\u001f\u007f\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/gu, "")
    .replace(/\s+/gu, " ").trim();
  if (!text || Array.from(text).length > maxLength || PII_PATTERN.test(text)) return null;
  return text.replace(/[\\*_~|`]/gu, "\\$&");
}

function safeTopicCategory(value: string | null | undefined): string | null {
  const topic = safeText(value, 30);
  if (!topic) return null;
  if (/(?:機材|楽器|ギター|ベース|アンプ|エフェクター|ドラム)/iu.test(topic)) return "楽器・機材の話題";
  if (/(?:曲|練習|演奏|コピー|バンド|歌)/iu.test(topic)) return "曲・練習の話題";
  if (/(?:ライブ|本番|発表|ステージ)/iu.test(topic)) return "ライブ・発表の話題";
  if (/(?:質問|相談|教えて)/iu.test(topic)) return "質問・相談";
  return "会話の話題あり";
}

function getRoomPatrolWebhookUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !["discord.com", "discordapp.com"].includes(url.hostname)
      || url.username || url.password || !/^\/api\/webhooks\/\d+\/[^/]+\/?$/u.test(url.pathname)) {
      throw new Error("invalid");
    }
    return url.toString();
  } catch {
    throw new Error("DISCORD_WEBHOOK_URL must be an HTTPS Discord webhook URL.");
  }
}

async function sendDiscordWebhook(url: string, payload: PatrolWebhookPayload): Promise<void> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000)
    });
  } catch {
    throw new Error("Discord room patrol webhook request failed.");
  }
  if (!response.ok) throw new Error(`Discord room patrol webhook failed (${response.status}).`);
}

function buildPayload(
  tablesForReport: PatrolTable[],
  activeCount: number,
  generatedAt: Date,
  summary: string
): PatrolWebhookPayload {
  return {
    embeds: [{
      title: "Matti 部室パトロール",
      description: `${activeCount}人がアクティブです。\n${summary}`,
      color: 0x83b8e3,
      fields: tablesForReport.map((table) => ({
        name: `${table.name} · 着席 ${table.seatCount}人`,
        value: table.topic || "安全な話題要約はありません。",
        inline: true
      })),
      timestamp: generatedAt.toISOString()
    }],
    allowed_mentions: { parse: [] }
  };
}

function mapOverrides(rows: RoomPatrolOverrideRow[]): Map<string, RoomOverride> {
  return new Map(rows.map((row) => [row.target, {
    action: row.action,
    expiresAt: row.expiresAt,
    startsAt: row.startsAt
  }]));
}

export async function runRoomPatrol(
  overrides: Partial<RoomPatrolDependencies> = {}
): Promise<{ sent: number; skipped: string }> {
  const dependencies = { ...defaultDependencies, ...overrides };
  const webhookUrl = getRoomPatrolWebhookUrl(dependencies.environment.DISCORD_WEBHOOK_URL);
  if (!webhookUrl) return { sent: 0, skipped: "webhook_not_configured" };
  if (dependencies.emergencyClosed()) return { sent: 0, skipped: "room_closed" };

  const now = dependencies.now();
  if (!await dependencies.intervalDue(now)) return { sent: 0, skipped: "interval_not_elapsed" };
  const cutoff = new Date(now.getTime() - PRESENCE_TTL_MS).toISOString();
  const [presence, overrideRows] = await Promise.all([
    dependencies.getPresence(cutoff),
    dependencies.getOverrides()
  ]);
  if (presence.length === 0) return { sent: 0, skipped: "no_active_users" };

  const overrideMap = mapOverrides(overrideRows);
  const fallbackOpen = dependencies.alwaysOpen() || isWithinRoomHours(now);
  const activeUsers: RoomPatrolPresenceRow[] = [];
  const schools = new Map<string, RoomPatrolPresenceRow[]>();
  for (const row of presence) schools.set(row.school_name, [...(schools.get(row.school_name) || []), row]);

  for (const [schoolName, schoolPresence] of schools) {
    const roomOverride = getEffectiveRoomOverride(schoolName, overrideMap, now);
    if (roomOverride?.action === "close") continue;
    if (!roomOverride && !fallbackOpen) continue;
    activeUsers.push(...schoolPresence);
  }
  if (activeUsers.length === 0) return { sent: 0, skipped: "room_closed" };
  if (!await dependencies.claimInterval(now)) return { sent: 0, skipped: "interval_already_claimed" };

  try {
    const topicRows = await dependencies.getTopics();
    const reportTables = tables.map((table) => ({
      id: table.id,
      name: table.name,
      seatCount: activeUsers.filter((row) => row.sitting_table_id === table.id).length,
      topic: safeTopicCategory(
        topicRows.find((row) => row.id === table.id
          && row.topic_updated_at
          && Date.parse(row.topic_updated_at) > now.getTime() - TOPIC_TTL_MS
          && Date.parse(row.topic_updated_at) <= now.getTime())?.current_topic
      )
    }));
    const safeTables = reportTables.map(({ name, seatCount, topic }) => ({ name, seatCount, topic }));
    let summary = "着席状況と登録済みの話題を確認しました。";
    try {
      const aiSummary = await dependencies.makeSummary(safeTables, activeUsers.length);
      const safeSummary = safeText(aiSummary, 80);
      if (safeSummary && ROOM_PATROL_SUMMARIES.some((candidate) => candidate === safeSummary)) summary = safeSummary;
      else console.warn("Room patrol AI summary was unavailable or failed safety validation.");
    } catch (error) {
      console.error("Room patrol AI summary failed", error);
      summary = "AI要約は利用できません。集計済みの着席状況を報告します。";
    }

    await dependencies.send(webhookUrl, buildPayload(reportTables, activeUsers.length, now, summary));
  } catch (error) {
    try {
      await dependencies.updateInterval("failed");
    } catch (recordError) {
      console.error("Room patrol interval failure could not be recorded", recordError);
    }
    throw error;
  }

  await dependencies.updateInterval("sent");
  return { sent: 1, skipped: "" };
}
