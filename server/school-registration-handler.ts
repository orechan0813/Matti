import { persistSchoolRegistration } from "./supabase.ts";

export interface SchoolRegistration {
  source: "school" | "tutti";
  schoolName: string;
  clubName: string;
  applicantName: string;
  applicantRole: string;
  email: string;
  advisorEmail: string;
  activityMemo: string;
  tuttiAdminEmail?: string;
}

function cleanRequired(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim();
  if (!cleaned || cleaned.length > maxLength || /[\u0000-\u001f\u007f]/u.test(cleaned)) return null;
  return cleaned;
}

export function parseSchoolRegistration(input: unknown): SchoolRegistration | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const data = input as Record<string, unknown>;
  const source = data.source === undefined ? "school" : data.source;
  const schoolName = cleanRequired(data.schoolName, 100);
  const clubName = cleanRequired(data.clubName, 80);
  const activityMemo = data.activityMemo === undefined
    ? ""
    : typeof data.activityMemo === "string" ? data.activityMemo.trim() : null;

  if (source === "tutti") {
    const tuttiAdminEmail = cleanRequired(data.tuttiAdminEmail, 254);
    if (!schoolName || !clubName || !tuttiAdminEmail
      || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(tuttiAdminEmail)
      || activityMemo === null || activityMemo.length > 1000
      || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(activityMemo)) {
      return null;
    }
    return {
      source,
      schoolName,
      clubName,
      applicantName: "Tutti管理者",
      applicantRole: "Tutti管理者",
      email: tuttiAdminEmail,
      advisorEmail: tuttiAdminEmail,
      activityMemo,
      tuttiAdminEmail
    };
  }
  if (source !== "school") return null;

  const applicantName = cleanRequired(data.applicantName, 80);
  const applicantRole = cleanRequired(data.applicantRole, 40);
  const email = cleanRequired(data.email, 254);
  const advisorEmail = cleanRequired(data.advisorEmail, 254);

  if (!schoolName || !clubName || !applicantName || !applicantRole || !email
    || !advisorEmail
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(advisorEmail)
    || activityMemo === null || activityMemo.length > 1000
    || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(activityMemo)) {
    return null;
  }

  return { source, schoolName, clubName, applicantName, applicantRole, email, advisorEmail, activityMemo };
}

function escapeDiscordMarkdown(value: string): string {
  return value.replace(/([\\_*~`|>])/gu, "\\$1");
}

function truncateDiscordField(value: string, maxLength: number): string {
  const characters = Array.from(value);
  return characters.length <= maxLength
    ? value
    : `${characters.slice(0, maxLength - 1).join("")}…`;
}

export function createSchoolRegistrationWebhookBody(application: SchoolRegistration) {
  return {
    allowed_mentions: { parse: [] as string[] },
    embeds: [{
      title: "新規学校登録申請",
      color: 0xc2945a,
      fields: [
        { name: "申請種別", value: application.source === "tutti" ? "Tutti連携" : "学校登録", inline: true },
        { name: "学校名", value: escapeDiscordMarkdown(application.schoolName), inline: true },
        { name: "部活名", value: escapeDiscordMarkdown(application.clubName), inline: true },
        ...(application.source === "tutti"
          ? [{ name: "Tutti管理者メール", value: escapeDiscordMarkdown(application.tuttiAdminEmail || application.email), inline: true }]
          : [
              { name: "申請者", value: escapeDiscordMarkdown(application.applicantName), inline: true },
              { name: "役職", value: escapeDiscordMarkdown(application.applicantRole), inline: true },
              { name: "連絡用メール", value: escapeDiscordMarkdown(application.email), inline: true },
              { name: "顧問メール", value: escapeDiscordMarkdown(application.advisorEmail), inline: true }
            ]),
        {
          name: "活動状況・補足メモ",
          value: truncateDiscordField(escapeDiscordMarkdown(application.activityMemo || "記載なし"), 1024),
          inline: false
        }
      ],
      footer: { text: "Matti 運営用・申請者情報を含みます" },
      timestamp: new Date().toISOString()
    }]
  };
}

export function createSchoolRegistrationBotMessage(application: SchoolRegistration, registrationId: string) {
  const body = createSchoolRegistrationWebhookBody(application);
  return {
    ...body,
    components: [{
      type: 1,
      components: [
        {
          type: 2,
          style: 3,
          label: "✅ 承認して合言葉設定URLを発行",
          custom_id: `school-approve:${registrationId}`
        },
        {
          type: 2,
          style: 4,
          label: "❌ 却下する",
          custom_id: `school-reject:${registrationId}`
        }
      ]
    }]
  };
}

export async function forwardSchoolRegistration(
  application: SchoolRegistration,
  registrationId: string,
  environment: NodeJS.ProcessEnv = process.env,
  send: typeof fetch = fetch
): Promise<boolean> {
  const token = environment.DISCORD_BOT_TOKEN;
  const channelId = environment.DISCORD_CHANNEL_ID;
  if (!token || !channelId) return false;
  try {
    const response = await send(`https://discord.com/api/v10/channels/${channelId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bot ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(createSchoolRegistrationBotMessage(application, registrationId)),
      signal: AbortSignal.timeout(10_000)
    });
    return response.ok;
  } catch {
    return false;
  }
}

interface ApiRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface ApiResponse {
  setHeader(name: string, value: string): void;
  status(code: number): this;
  json(body: unknown): this;
  end(): this;
}

export interface SchoolRegistrationHandlerDependencies {
  persist: (application: SchoolRegistration) => Promise<string>;
  notifyDiscord: (application: SchoolRegistration, registrationId: string) => Promise<boolean>;
}

const defaultDependencies: SchoolRegistrationHandlerDependencies = {
  persist: persistSchoolRegistration,
  notifyDiscord: forwardSchoolRegistration
};

function firstHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function isTrustedOrigin(request: ApiRequest, origin: string): boolean {
  const configuredOrigins = (process.env.CLIENT_ORIGIN || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (configuredOrigins.includes(origin)) return true;

  const host = (firstHeader(request.headers["x-forwarded-host"]) || firstHeader(request.headers.host))?.toLowerCase();
  if (!host) return false;
  try {
    const parsedOrigin = new URL(origin);
    const forwardedProtocol = firstHeader(request.headers["x-forwarded-proto"])?.split(",")[0].trim();
    const expectedProtocol = forwardedProtocol
      ? `${forwardedProtocol}:`
      : host.startsWith("localhost:") || host.startsWith("127.0.0.1:")
        ? "http:"
        : "https:";
    return parsedOrigin.host === host && parsedOrigin.protocol === expectedProtocol;
  } catch {
    return false;
  }
}

function parseRequestBody(body: unknown): unknown {
  if (typeof body !== "string") return body;
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return null;
  }
}

export async function schoolRegistrationHandler(
  request: ApiRequest,
  response: ApiResponse,
  dependencies: SchoolRegistrationHandlerDependencies = defaultDependencies
): Promise<void> {
  const origin = firstHeader(request.headers.origin);
  const trustedOrigin = !origin || isTrustedOrigin(request, origin);

  if (origin && trustedOrigin) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Vary", "Origin");
  }
  if (request.method === "OPTIONS") {
    if (!trustedOrigin) {
      response.status(403).json({ error: "この接続元からは申請できません。" });
      return;
    }
    response.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    response.setHeader("Access-Control-Max-Age", "86400");
    response.status(204).end();
    return;
  }
  if (!trustedOrigin) {
    response.status(403).json({ error: "この接続元からは申請できません。" });
    return;
  }
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST, OPTIONS");
    response.status(405).json({ error: "POSTで送信してください。" });
    return;
  }

  const application = parseSchoolRegistration(parseRequestBody(request.body));
  if (!application) {
    response.status(400).json({ error: "入力内容を確認してください。必須項目・文字数・メールアドレスをご確認ください。" });
    return;
  }
  try {
    const registrationId = await dependencies.persist(application);
    const botToken = process.env.DISCORD_BOT_TOKEN;
    const channelId = process.env.DISCORD_CHANNEL_ID;
    if (botToken && channelId) {
      try {
        if (!await dependencies.notifyDiscord(application, registrationId)) {
          console.error("Vercel school registration Discord notification failed.");
        }
      } catch (error) {
        console.error("Vercel school registration Discord notification failed.", error);
      }
    } else {
      console.warn("DISCORD_BOT_TOKEN and DISCORD_CHANNEL_ID are not configured; school registration was saved without Discord notification.");
    }
  } catch (error) {
    console.error("Vercel school registration persistence failed.", error);
    response.status(503).json({ error: "申請を保存できませんでした。時間をおいて再度お試しください。" });
    return;
  }
  response.status(201).json({ ok: true });
}

export default schoolRegistrationHandler;
