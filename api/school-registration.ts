import { forwardSchoolRegistration, parseSchoolRegistration } from "../server/school-registration.ts";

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

export async function schoolRegistrationHandler(request: ApiRequest, response: ApiResponse): Promise<void> {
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
  const webhookUrl = process.env.DISCORD_WEBHOOK_URL;
  if (!webhookUrl) {
    response.status(503).json({ error: "申請窓口は現在準備中です。顧問の先生を通じて運営へご相談ください。" });
    return;
  }
  if (!await forwardSchoolRegistration(application, webhookUrl)) {
    console.error("Vercel school registration Discord notification failed.");
    response.status(503).json({ error: "申請を運営へ届けられませんでした。時間をおいて再度お試しください。" });
    return;
  }
  response.status(201).json({ ok: true });
}

export default schoolRegistrationHandler;
