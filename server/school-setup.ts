import { randomBytes, randomUUID } from "node:crypto";
import {
  sendSchoolApprovalEmails,
  sendSchoolManagementEmail,
  isSchoolApprovalEmailConfigured
} from "./email.ts";
import {
  claimSupabaseSchoolRegistration,
  completeSchoolSetup,
  createPassphraseHash,
  generateInviteCode,
  hashInviteCode,
  inspectSchoolSetup,
  manageSchool,
  requestSchoolManagement,
  updateSchoolRegistrationNotificationStatus
} from "./supabase.ts";
import type { SchoolApprovalEmailTargets, SchoolManagementEmailTargets } from "./supabase.ts";

export const SCHOOL_SETUP_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
export const SCHOOL_MANAGEMENT_TOKEN_TTL_MS = 20 * 60 * 1000;

export function schoolSetupTokenExpiry(now = new Date()): string {
  return new Date(now.getTime() + SCHOOL_SETUP_TOKEN_TTL_MS).toISOString();
}

export interface SchoolSetupApprovalDependencies {
  claim: (input: {
    registrationId: string;
    setupTokenHash: string;
    expiresAt: string;
    decidedBy: string | null;
    setupTokenId: string;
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

function schoolSetupUrl(
  token: string,
  challengeId: string,
  mode: "initialize" | "manage",
  source: "school" | "tutti",
  environment: NodeJS.ProcessEnv
): string {
  const configuredUrl = environment.MATTI_APP_URL;
  if (!configuredUrl) throw new Error("MATTI_APP_URL must be configured to send school setup emails.");
  const appUrl = new URL(configuredUrl);
  if (appUrl.protocol !== "https:"
    && !(appUrl.protocol === "http:" && ["localhost", "127.0.0.1"].includes(appUrl.hostname))) {
    throw new Error("MATTI_APP_URL must use HTTPS outside local development.");
  }
  const setupUrl = new URL(source === "tutti" && mode === "initialize" ? "/setup-passphrase" : "/setup", appUrl);
  setupUrl.searchParams.set("token", token);
  setupUrl.searchParams.set("challenge", challengeId);
  if (mode === "manage") setupUrl.searchParams.set("manage", "1");
  return setupUrl.toString();
}

export function isSchoolSetupEmailConfigured(environment: NodeJS.ProcessEnv = process.env): boolean {
  if (!isSchoolApprovalEmailConfigured(environment)) return false;
  try {
    schoolSetupUrl("configuration-check", randomUUID(), "initialize", "school", environment);
    return true;
  } catch {
    return false;
  }
}

export async function approveSchoolRegistrationAndNotify(
  registrationId: string,
  decidedBy: string | null,
  dependencies: SchoolSetupApprovalDependencies = defaultApprovalDependencies
): Promise<{ expiresAt: string; setupUrl: string; emailStatus: "sent" | "failed" | "not_configured" } | null> {
  const setupToken = randomBytes(32).toString("base64url");
  const setupTokenId = randomUUID();
  const expiresAt = schoolSetupTokenExpiry(dependencies.now());
  schoolSetupUrl(setupToken, setupTokenId, "initialize", "school", dependencies.environment);
  const approved = await dependencies.claim({
    registrationId,
    setupTokenHash: hashInviteCode(setupToken),
    expiresAt,
    decidedBy,
    setupTokenId
  });
  if (!approved) return null;
  const setupUrl = schoolSetupUrl(setupToken, setupTokenId, "initialize", approved.source, dependencies.environment);

  const saveNotificationStatus = async (status: "sent" | "failed") => {
    try {
      await dependencies.updateNotificationStatus(registrationId, status);
    } catch (error) {
      console.error(`Could not save school setup email ${status} status`, error);
    }
  };
  if (!isSchoolApprovalEmailConfigured(dependencies.environment)) {
    await saveNotificationStatus("failed");
    return { expiresAt, setupUrl, emailStatus: "not_configured" };
  }
  try {
    await dependencies.sendEmail(approved, setupUrl, expiresAt);
    await saveNotificationStatus("sent");
    return { expiresAt, setupUrl, emailStatus: "sent" };
  } catch (error) {
    console.error("School setup email delivery failed", error);
    await saveNotificationStatus("failed");
    return { expiresAt, setupUrl, emailStatus: "failed" };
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
  initialize: (input: {
    challengeId: string | null;
    setupTokenHash: string;
    passphraseHash: string;
    inviteCodeHash: string;
    label: string;
    maxUses: number;
    expiresAt: string;
  }) => Promise<{
    registrationId: string;
    schoolName: string;
    clubName: string;
    source: "school" | "tutti";
    inviteId: string;
    maxUses: number;
    expiresAt: string;
  } | null>;
  inspect: (input: { challengeId: string | null; setupTokenHash: string }) => ReturnType<typeof inspectSchoolSetup>;
  requestManagement: (input: {
    schoolName: string;
    email: string;
    challengeId: string;
    tokenHash: string;
    expiresAt: string;
  }) => Promise<SchoolManagementEmailTargets | null>;
  manage: (input: {
    challengeId: string;
    tokenHash: string;
    action: "rotate" | "change_passphrase";
    passphraseHash: string | null;
    inviteCodeHash: string | null;
    label: string;
    maxUses: number;
    expiresAt: string;
  }) => Promise<{ status: "ok" | "invalid" | "limit"; inviteId: string | null }>;
  sendManagementEmail: (
    application: SchoolManagementEmailTargets,
    setupUrl: string,
    expiresAt: string
  ) => Promise<void>;
  environment: NodeJS.ProcessEnv;
  now: () => Date;
}

const defaultSetupDependencies: SchoolSetupHandlerDependencies = {
  initialize: completeSchoolSetup,
  inspect: inspectSchoolSetup,
  requestManagement: requestSchoolManagement,
  manage: manageSchool,
  sendManagementEmail: (application, setupUrl, expiresAt) =>
    sendSchoolManagementEmail(application, setupUrl, expiresAt),
  environment: process.env,
  now: () => new Date()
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

function parseBody(body: unknown): Record<string, unknown> | null {
  if (typeof body === "string") {
    try {
      body = JSON.parse(body) as unknown;
    } catch {
      return null;
    }
  }
  return body && typeof body === "object" && !Array.isArray(body)
    ? body as Record<string, unknown>
    : null;
}

function cleanPassphrase(value: unknown): string | null {
  return typeof value === "string" && value.trim().length >= 16
    && value.length <= 256 && !/[\u0000-\u001f\u007f]/u.test(value)
    ? value
    : null;
}

function getInviteOptions(data: Record<string, unknown>, now: Date) {
  const maxUses = data.maxUses;
  const expiresInDays = data.expiresInDays;
  const label = typeof data.label === "string" ? data.label.trim() : "学校招待";
  if (typeof maxUses !== "number" || !Number.isInteger(maxUses) || maxUses < 1 || maxUses > 10_000
    || typeof expiresInDays !== "number" || !Number.isInteger(expiresInDays)
    || expiresInDays < 1 || expiresInDays > 365 || !label || label.length > 80
    || /[\u0000-\u001f\u007f]/u.test(label)) return null;
  return {
    label,
    maxUses,
    expiresAt: new Date(now.getTime() + expiresInDays * 24 * 60 * 60 * 1000).toISOString()
  };
}

function getTuttiInviteOptions(now: Date) {
  return {
    label: "Tutti専用招待コード",
    maxUses: 10_000,
    expiresAt: new Date(now.getTime() + 3650 * 24 * 60 * 60 * 1000).toISOString()
  };
}

export async function schoolSetupHandler(
  request: ApiRequest,
  response: ApiResponse,
  dependencies: SchoolSetupHandlerDependencies = defaultSetupDependencies
): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Referrer-Policy", "no-referrer");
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
  const data = parseBody(request.body);
  if (!data) {
    response.status(400).json({ error: "入力内容を確認してください。" });
    return;
  }

  const operation = data.operation;
  if (operation === "inspect") {
    const setupToken = typeof data.setupToken === "string" ? data.setupToken : "";
    const challengeId = typeof data.challengeId === "string" ? data.challengeId : null;
    if (!/^[A-Za-z0-9_-]{43}$/u.test(setupToken)
      || (challengeId !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(challengeId))) {
      response.status(400).json({ error: "専用URLを確認してください。" });
      return;
    }
    try {
      const setupInfo = await dependencies.inspect({ challengeId, setupTokenHash: hashInviteCode(setupToken) });
      if (!setupInfo || setupInfo.source !== "tutti") {
        response.status(403).json({ error: "専用URLは無効か、期限切れ、または使用済みです。" });
        return;
      }
      response.status(200).json({ ok: true, ...setupInfo });
    } catch (error) {
      console.error("School setup token inspection failed", error);
      response.status(503).json({ error: "申請内容を確認できませんでした。時間をおいて再度お試しください。" });
    }
    return;
  }

  if (operation === "request") {
    const schoolName = typeof data.schoolName === "string" ? data.schoolName.trim() : "";
    const email = typeof data.email === "string" ? data.email.trim() : "";
    if (!schoolName || schoolName.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)
      || email.length > 254) {
      response.status(400).json({ error: "学校名と登録メールアドレスを確認してください。" });
      return;
    }
    const token = randomBytes(32).toString("base64url");
    const challengeId = randomUUID();
    const expiresAt = new Date(dependencies.now().getTime() + SCHOOL_MANAGEMENT_TOKEN_TTL_MS).toISOString();
    try {
      const application = await dependencies.requestManagement({
        schoolName,
        email,
        challengeId,
        tokenHash: hashInviteCode(token),
        expiresAt
      });
      if (application && isSchoolSetupEmailConfigured(dependencies.environment)) {
        const setupUrl = schoolSetupUrl(token, challengeId, "manage", application.source, dependencies.environment);
        try {
          await dependencies.sendManagementEmail(application, setupUrl, expiresAt);
        } catch (error) {
          console.error("School management email delivery failed", error);
        }
      }
      response.status(202).json({ ok: true, message: "登録情報が一致する場合、メールに管理用リンクを送信しました。" });
    } catch (error) {
      console.error("School management link request failed", error);
      response.status(202).json({ ok: true, message: "登録情報が一致する場合、メールに管理用リンクを送信しました。" });
    }
    return;
  }

  if (operation === "manage") {
    const challengeId = typeof data.challengeId === "string" ? data.challengeId : "";
    const token = typeof data.token === "string" ? data.token : "";
    const action = data.action;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(challengeId)
      || !token || token.length > 256
      || !["rotate", "change_passphrase"].includes(String(action))) {
      response.status(400).json({ error: "管理リンクまたは入力内容を確認してください。" });
      return;
    }
    const selectedAction = action as "rotate" | "change_passphrase";
    if (selectedAction === "rotate" && data.confirmRotation !== true) {
      response.status(400).json({ error: "現在の招待コードが無効になることを確認してください。" });
      return;
    }
    const needsPassphrase = selectedAction !== "rotate";
    const passphrase = needsPassphrase ? cleanPassphrase(data.passphrase) : null;
    if (needsPassphrase && (!passphrase || data.passphraseConfirm !== passphrase)) {
      response.status(400).json({ error: "合言葉は16〜256文字で入力し、確認欄と一致させてください。" });
      return;
    }
    const inviteOptions = selectedAction === "change_passphrase"
      ? { label: "学校招待", maxUses: 1, expiresAt: dependencies.now().toISOString() }
      : getInviteOptions(data, dependencies.now());
    if (!inviteOptions) {
      response.status(400).json({ error: "招待コードの利用回数と有効期限を確認してください。" });
      return;
    }
    const code = selectedAction === "change_passphrase" ? null : generateInviteCode();
    try {
      const result = await dependencies.manage({
        challengeId,
        tokenHash: hashInviteCode(token),
        action: selectedAction,
        passphraseHash: passphrase ? createPassphraseHash(passphrase) : null,
        inviteCodeHash: code ? hashInviteCode(code) : null,
        ...inviteOptions
      });
      if (result.status === "invalid") {
        response.status(403).json({ error: "管理リンクが無効・期限切れ、または使用済みです。" });
        return;
      }
      if (result.status === "limit") {
        response.status(429).json({ error: "招待コードの発行上限に達しました。時間をおいて再度お試しください。" });
        return;
      }
      response.status(code ? 201 : 200).json({
        ok: true,
        ...(code ? { inviteCode: code, expiresAt: inviteOptions.expiresAt, maxUses: inviteOptions.maxUses } : {})
      });
    } catch (error) {
      console.error("School management operation failed", error);
      response.status(503).json({ error: "学校設定を更新できませんでした。時間をおいて再度お試しください。" });
    }
    return;
  }

  const setupToken = typeof data.setupToken === "string" ? data.setupToken : "";
  const challengeId = typeof data.challengeId === "string" ? data.challengeId : null;
  const passphrase = cleanPassphrase(data.passphrase);
  if (!/^[A-Za-z0-9_-]{43}$/u.test(setupToken)
    || (challengeId !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(challengeId))
    || !passphrase || data.passphraseConfirm !== passphrase) {
    response.status(400).json({ error: "専用URLと合言葉を確認してください。" });
    return;
  }
  const inviteOptions = data.tuttiSetup === true
    ? getTuttiInviteOptions(dependencies.now())
    : getInviteOptions(data, dependencies.now());
  if (!inviteOptions) {
    response.status(400).json({ error: "招待コードの利用回数と有効期限を確認してください。" });
    return;
  }
  const code = generateInviteCode();
  try {
    const result = await dependencies.initialize({
      challengeId,
      setupTokenHash: hashInviteCode(setupToken),
      passphraseHash: createPassphraseHash(passphrase),
      inviteCodeHash: hashInviteCode(code),
      ...inviteOptions
    });
    if (!result) {
      response.status(403).json({ error: "専用URLは無効か、期限切れ、または使用済みです。" });
      return;
    }
    response.status(201).json({
      ok: true,
      schoolName: result.schoolName,
      clubName: result.clubName,
      source: result.source,
      inviteCode: code,
      maxUses: result.maxUses,
      expiresAt: result.expiresAt
    });
  } catch (error) {
    console.error("School setup completion failed", error);
    response.status(503).json({ error: "学校設定を完了できません。時間をおいて再度お試しください。" });
  }
}

export default schoolSetupHandler;
