import { persistSchoolRegistration } from "../server/supabase.ts";

export interface SchoolRegistration {
  schoolName: string;
  clubName: string;
  applicantName: string;
  applicantRole: string;
  email: string;
  advisorEmail: string;
  activityMemo: string;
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
  const schoolName = cleanRequired(data.schoolName, 100);
  const clubName = cleanRequired(data.clubName, 80);
  const applicantName = cleanRequired(data.applicantName, 80);
  const applicantRole = cleanRequired(data.applicantRole, 40);
  const email = cleanRequired(data.email, 254);
  const advisorEmail = cleanRequired(data.advisorEmail, 254);
  const activityMemo = data.activityMemo === undefined
    ? ""
    : typeof data.activityMemo === "string" ? data.activityMemo.trim() : null;

  if (!schoolName || !clubName || !applicantName || !applicantRole || !email
    || !advisorEmail
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(advisorEmail)
    || activityMemo === null || activityMemo.length > 1000
    || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(activityMemo)) {
    return null;
  }

  return { schoolName, clubName, applicantName, applicantRole, email, advisorEmail, activityMemo };
}

function escapeDiscordMarkdown(value: string): string {
  return value.replace(/([\\_*~`|>])/gu, "\\$1");
}

export function createSchoolRegistrationWebhookBody(application: SchoolRegistration) {
  return {
    allowed_mentions: { parse: [] as string[] },
    embeds: [{
      title: "新規学校登録申請",
      color: 0xc2945a,
      fields: [
        { name: "学校名", value: escapeDiscordMarkdown(application.schoolName), inline: true },
        { name: "部活名", value: escapeDiscordMarkdown(application.clubName), inline: true },
        { name: "申請者", value: escapeDiscordMarkdown(application.applicantName), inline: true },
        { name: "役職", value: escapeDiscordMarkdown(application.applicantRole), inline: true },
        { name: "連絡用メール", value: escapeDiscordMarkdown(application.email), inline: true },
        { name: "顧問メール", value: escapeDiscordMarkdown(application.advisorEmail), inline: true },
        { name: "活動状況・補足メモ", value: escapeDiscordMarkdown(application.activityMemo || "記載なし"), inline: false }
      ],
      footer: { text: "Matti 運営用・申請者情報を含みます" },
      timestamp: new Date().toISOString()
    }]
  };
}

export async function forwardSchoolRegistration(
  application: SchoolRegistration,
  webhookUrl: string
): Promise<boolean> {
  try {
    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(createSchoolRegistrationWebhookBody(application)),
      signal: AbortSignal.timeout(10_000)
    });
    return response.ok;
  } catch {
    return false;
  }
}

export const SCHOOL_APPROVAL_INVITE_MAX_USES = 25;
export const SCHOOL_APPROVAL_INVITE_TTL_MS = 30 * 60 * 1000;

export function schoolApprovalInviteExpiry(now = new Date()): string {
  return new Date(now.getTime() + SCHOOL_APPROVAL_INVITE_TTL_MS).toISOString();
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
  persist: (application: SchoolRegistration) => Promise<unknown>;
  notifyDiscord: (application: SchoolRegistration, webhookUrl: string) => Promise<boolean>;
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
    await dependencies.persist(application);
  } catch (error) {
    console.error("Vercel school registration persistence failed.", error);
    response.status(503).json({ error: "申請を保存できませんでした。時間をおいて再度お試しください。" });
    return;
  }
  const webhookUrl = process.env.DISCORD_WEBHOOK_URL;
  if (webhookUrl) {
    try {
      if (!await dependencies.notifyDiscord(application, webhookUrl)) {
        console.error("Vercel school registration Discord notification failed.");
      }
    } catch (error) {
      console.error("Vercel school registration Discord notification failed.", error);
    }
  } else {
    console.warn("DISCORD_WEBHOOK_URL is not configured; school registration was saved without Discord notification.");
  }
  response.status(201).json({ ok: true });
}

export default schoolRegistrationHandler;
