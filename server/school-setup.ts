import { randomBytes } from "node:crypto";
import { isMessageSafe, redactSafetyExcerpt } from "./safety.ts";
import { sendSchoolApprovalEmails, isSchoolApprovalEmailConfigured } from "./email.ts";
import {
  claimSupabaseSchoolRegistration,
  completeSchoolSetup,
  hashInviteCode,
  recordSupabaseSafetyEvent,
  updateSchoolRegistrationNotificationStatus
} from "./supabase.ts";
import type { SchoolApprovalEmailTargets, SchoolSetupProfile } from "./supabase.ts";

export const SCHOOL_SETUP_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

export function schoolSetupTokenExpiry(now = new Date()): string {
  return new Date(now.getTime() + SCHOOL_SETUP_TOKEN_TTL_MS).toISOString();
}

export interface SchoolSetupApprovalDependencies {
  claim: (input: {
    registrationId: string;
    setupTokenHash: string;
    expiresAt: string;
    decidedBy: string | null;
  }) => Promise<SchoolApprovalEmailTargets | null>;
  sendEmail: (
    application: SchoolApprovalEmailTargets,
    setupUrl: string,
    expiresAt: string
  ) => Promise<void>;
  updateNotificationStatus: (registrationId: string, status: "sent" | "failed") => Promise<void>;
  environment: NodeJS.ProcessEnv;
  now: () => Date;
}

const defaultApprovalDependencies: SchoolSetupApprovalDependencies = {
  claim: claimSupabaseSchoolRegistration,
  sendEmail: (application, setupUrl, expiresAt) => sendSchoolApprovalEmails(application, setupUrl, expiresAt),
  updateNotificationStatus: updateSchoolRegistrationNotificationStatus,
  environment: process.env,
  now: () => new Date()
};

function schoolSetupUrl(token: string, environment: NodeJS.ProcessEnv): string {
  const configuredUrl = environment.MATTI_APP_URL;
  if (!configuredUrl) throw new Error("MATTI_APP_URL must be configured to send school setup emails.");
  const appUrl = new URL(configuredUrl);
  if (appUrl.protocol !== "https:"
    && !(appUrl.protocol === "http:" && ["localhost", "127.0.0.1"].includes(appUrl.hostname))) {
    throw new Error("MATTI_APP_URL must use HTTPS outside local development.");
  }
  const setupUrl = new URL("/setup", appUrl);
  setupUrl.searchParams.set("token", token);
  return setupUrl.toString();
}

export function isSchoolSetupEmailConfigured(environment: NodeJS.ProcessEnv = process.env): boolean {
  if (!isSchoolApprovalEmailConfigured(environment)) return false;
  try {
    schoolSetupUrl("configuration-check", environment);
    return true;
  } catch {
    return false;
  }
}

export async function approveSchoolRegistrationAndNotify(
  registrationId: string,
  decidedBy: string | null,
  dependencies: SchoolSetupApprovalDependencies = defaultApprovalDependencies
): Promise<{ expiresAt: string } | null> {
  if (!isSchoolSetupEmailConfigured(dependencies.environment)) {
    throw new Error("Resend and MATTI_APP_URL must be configured to send school setup emails.");
  }
  const setupToken = randomBytes(32).toString("base64url");
  const expiresAt = schoolSetupTokenExpiry(dependencies.now());
  const setupUrl = schoolSetupUrl(setupToken, dependencies.environment);
  const approved = await dependencies.claim({
    registrationId,
    setupTokenHash: hashInviteCode(setupToken),
    expiresAt,
    decidedBy
  });
  if (!approved) return null;

  try {
    await dependencies.sendEmail(approved, setupUrl, expiresAt);
    await dependencies.updateNotificationStatus(registrationId, "sent");
    return { expiresAt };
  } catch (error) {
    try {
      await dependencies.updateNotificationStatus(registrationId, "failed");
    } catch (statusError) {
      console.error("Could not save school setup email failure", statusError);
    }
    throw error;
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
}

export interface SchoolSetupHandlerDependencies {
  complete: (input: SchoolSetupProfile & {
    setupTokenHash: string;
    sessionTokenHash: string;
  }) => Promise<{ user: import("../src/types.ts").User; expiresAt: string } | null>;
  isProfileSafe: (profile: SchoolSetupProfile) => Promise<boolean>;
  recordUnsafeProfile: (profile: SchoolSetupProfile) => Promise<void>;
}

const defaultSetupDependencies: SchoolSetupHandlerDependencies = {
  complete: completeSchoolSetup,
  isProfileSafe: (profile) => isMessageSafe(`${profile.nickname} ${profile.favoriteBand} ${profile.bio}`),
  recordUnsafeProfile: async (profile) => recordSupabaseSafetyEvent({
    event_type: "filter_block",
    table_id: "学校登録セットアップ",
    excerpt: redactSafetyExcerpt(`${profile.nickname} ${profile.favoriteBand} ${profile.bio}`)
  })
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
    const protocol = firstHeader(request.headers["x-forwarded-proto"])?.split(",")[0].trim()
      || (host.startsWith("localhost:") || host.startsWith("127.0.0.1:") ? "http" : "https");
    return parsedOrigin.host === host && parsedOrigin.protocol === `${protocol}:`;
  } catch {
    return false;
  }
}

function parseSchoolSetupProfile(body: unknown): (SchoolSetupProfile & { setupToken: string }) | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const data = body as Record<string, unknown>;
  const setupToken = data.setupToken;
  const nickname = typeof data.nickname === "string" ? data.nickname.trim() : "";
  const avatar = data.avatarColor;
  const part = data.part;
  const favoriteBand = typeof data.bandName === "string" ? data.bandName.trim() : "";
  const bio = typeof data.tagline === "string" ? data.tagline.trim() : "";
  if (typeof setupToken !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(setupToken)
    || !/^[\p{L}\p{N}_ー-]{1,16}$/u.test(nickname)
    || typeof avatar !== "string" || !/^#[0-9a-f]{6}$/iu.test(avatar)
    || typeof part !== "string" || !["Vo", "Gt", "Ba", "Dr", "Key", "Other"].includes(part)
    || favoriteBand.length > 40 || bio.length > 80) {
    return null;
  }
  return { setupToken, nickname, avatar, part, favoriteBand, bio };
}

export async function schoolSetupHandler(
  request: ApiRequest,
  response: ApiResponse,
  dependencies: SchoolSetupHandlerDependencies = defaultSetupDependencies
): Promise<void> {
  const origin = firstHeader(request.headers.origin);
  if (origin && !isTrustedOrigin(request, origin)) {
    response.status(403).json({ error: "この接続元からは登録できません。" });
    return;
  }
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    response.status(405).json({ error: "POSTで送信してください。" });
    return;
  }
  const profile = parseSchoolSetupProfile(request.body);
  if (!profile) {
    response.status(400).json({ error: "入力内容または専用URLを確認してください。" });
    return;
  }

  const { setupToken, ...memberProfile } = profile;
  try {
    if (!await dependencies.isProfileSafe(memberProfile)) {
      try {
        await dependencies.recordUnsafeProfile(memberProfile);
      } catch (error) {
        console.error("School setup safety event could not be persisted", error);
      }
      response.status(400).json({ error: "プロフィールに個人情報や使用できない表現は入力できません。" });
      return;
    }
  } catch (error) {
    console.error("School setup profile safety check failed", error);
    response.status(503).json({ error: "安全確認を完了できませんでした。時間をおいて再度お試しください。" });
    return;
  }

  const sessionToken = randomBytes(32).toString("base64url");
  try {
    const joined = await dependencies.complete({
      ...memberProfile,
      setupTokenHash: hashInviteCode(setupToken),
      sessionTokenHash: hashInviteCode(sessionToken)
    });
    if (!joined) {
      response.status(403).json({ error: "専用URLは無効か、期限切れ、または使用済みです。" });
      return;
    }
    response.status(201).json({ token: sessionToken, user: joined.user });
  } catch (error) {
    console.error("School setup completion failed", error);
    response.status(503).json({ error: "登録を完了できません。時間をおいて再度お試しください。" });
  }
}

export default schoolSetupHandler;
