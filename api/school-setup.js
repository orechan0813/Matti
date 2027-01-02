// server/school-setup.ts
import { randomBytes, randomUUID as randomUUID2 } from "node:crypto";

// server/email.ts
function getResendConfiguration(environment) {
  const apiKey = environment.RESEND_API_KEY;
  const from = environment.RESEND_FROM_EMAIL;
  if (!apiKey || !from) {
    throw new Error("RESEND_API_KEY and RESEND_FROM_EMAIL must be configured to send approval emails.");
  }
  return { apiKey, from };
}
async function sendSchoolApprovalEmails(application, setupUrl, expiresAt, environment = process.env, send = fetch) {
  const { apiKey, from } = getResendConfiguration(environment);
  const recipients = application.source === "tutti" ? [application.tutti_admin_email || application.applicant_email] : [...new Map(
    [application.applicant_email, application.advisor_email].map((email) => [email.toLowerCase(), email])
  ).values()];
  const text = [
    application.source === "tutti" ? `${application.school_name}\u30FB${application.club_name} \u306ETutti\u767B\u9332\u7533\u8ACB\u304C\u627F\u8A8D\u3055\u308C\u307E\u3057\u305F\u3002` : `${application.school_name} \u306E\u767B\u9332\u7533\u8ACB\u304C\u627F\u8A8D\u3055\u308C\u307E\u3057\u305F\u3002`,
    ...application.source === "tutti" ? [] : [`\u7533\u8ACB\u8005: ${application.applicant_name}`],
    "",
    `\u6709\u52B9\u671F\u9650: ${new Date(expiresAt).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })}`,
    "",
    application.source === "tutti" ? "\u6B21\u306E\u5C02\u7528URL\u304B\u3089\u7D44\u7E54\u306E\u5408\u8A00\u8449\u3092\u8A2D\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044\u3002\u8A2D\u5B9A\u5B8C\u4E86\u5F8C\u3001Tutti\u5C02\u7528\u62DB\u5F85\u30B3\u30FC\u30C9\u304C\u767A\u884C\u3055\u308C\u307E\u3059\u3002\u3053\u306EURL\u306F1\u56DE\u306E\u307F\u4F7F\u7528\u3067\u304D\u307E\u3059\u3002" : "\u6B21\u306E\u5C02\u7528URL\u304B\u3089\u5B66\u6821\u306E\u5408\u8A00\u8449\u3092\u8A2D\u5B9A\u3057\u3001\u6700\u521D\u306E\u62DB\u5F85\u30B3\u30FC\u30C9\u3092\u767A\u884C\u3057\u3066\u304F\u3060\u3055\u3044\u3002\u3053\u306EURL\u306F1\u56DE\u306E\u307F\u4F7F\u7528\u3067\u304D\u307E\u3059\u3002",
    setupUrl
  ].join("\n");
  const response = await send("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      from,
      to: recipients,
      subject: application.source === "tutti" ? "\u3010Matti\u3011Tutti\u767B\u9332\u7533\u8ACB\u304C\u627F\u8A8D\u3055\u308C\u307E\u3057\u305F" : "\u3010Matti\u3011\u5B66\u6821\u767B\u9332\u7533\u8ACB\u304C\u627F\u8A8D\u3055\u308C\u307E\u3057\u305F",
      text
    }),
    signal: AbortSignal.timeout(1e4)
  });
  if (!response.ok) {
    throw new Error(`Resend approval email request failed with status ${response.status}.`);
  }
}
async function sendSchoolManagementEmail(application, setupUrl, expiresAt, environment = process.env, send = fetch) {
  const { apiKey, from } = getResendConfiguration(environment);
  const recipients = application.source === "tutti" ? [application.tutti_admin_email || application.applicant_email] : [...new Map(
    [application.applicant_email, application.advisor_email].map((email) => [email.toLowerCase(), email])
  ).values()];
  const text = [
    `${application.school_name} \u306E\u62DB\u5F85\u30B3\u30FC\u30C9\u7BA1\u7406\u30EA\u30AF\u30A8\u30B9\u30C8\u3092\u53D7\u3051\u4ED8\u3051\u307E\u3057\u305F\u3002`,
    "",
    "\u6B21\u306E\u30EF\u30F3\u30BF\u30A4\u30E0URL\u304B\u3089\u5408\u8A00\u8449\u306E\u5909\u66F4\u307E\u305F\u306F\u62DB\u5F85\u30B3\u30FC\u30C9\u306E\u518D\u767A\u884C\u3092\u884C\u3048\u307E\u3059\u3002",
    "\u62DB\u5F85\u30B3\u30FC\u30C9\u3092\u518D\u767A\u884C\u3059\u308B\u3068\u3001\u4EE5\u524D\u306E\u30B3\u30FC\u30C9\u306F\u3059\u3050\u306B\u7121\u52B9\u306B\u306A\u308A\u307E\u3059\u3002",
    `\u6709\u52B9\u671F\u9650: ${new Date(expiresAt).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })}`,
    "\u3053\u306E\u64CD\u4F5C\u306B\u5FC3\u5F53\u305F\u308A\u304C\u306A\u3044\u5834\u5408\u306F\u3001\u3053\u306E\u30E1\u30FC\u30EB\u3092\u7121\u8996\u3057\u3066\u304F\u3060\u3055\u3044\u3002",
    setupUrl
  ].join("\n");
  const response = await send("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      from,
      to: recipients,
      subject: "\u3010Matti\u3011\u5B66\u6821\u306E\u62DB\u5F85\u30B3\u30FC\u30C9\u7BA1\u7406\u30EA\u30F3\u30AF",
      text
    }),
    signal: AbortSignal.timeout(1e4)
  });
  if (!response.ok) {
    throw new Error(`Resend school management email request failed with status ${response.status}.`);
  }
}
function isSchoolApprovalEmailConfigured(environment = process.env) {
  return Boolean(environment.RESEND_API_KEY && environment.RESEND_FROM_EMAIL);
}

// server/supabase.ts
import { createHash, randomInt, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
var inviteAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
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
function hashInviteCode(code) {
  return createHash("sha256").update(code).digest("hex");
}
function generateInviteCode(length = 24) {
  if (!Number.isInteger(length) || length < 20 || length > 64) {
    throw new Error("Invite code length must be an integer between 20 and 64.");
  }
  return Array.from({ length }, () => inviteAlphabet[randomInt(inviteAlphabet.length)]).join("");
}
function createPassphraseHash(passphrase) {
  const salt = randomUUID().replaceAll("-", "");
  const derived = scryptSync(passphrase, salt, 64, { N: 16384, r: 8, p: 1 }).toString("hex");
  return `scrypt$16384$8$1$${salt}$${derived}`;
}
function throwIfError(error, operation) {
  if (error) throw new Error(`Supabase ${operation} failed: ${error.message}`);
}
async function completeSchoolSetup(input) {
  const { data, error } = await getSupabaseAdmin().rpc("matti_complete_school_setup", {
    p_challenge_id: input.challengeId,
    p_token_hash: input.setupTokenHash,
    p_passphrase_hash: input.passphraseHash,
    p_invite_code_hash: input.inviteCodeHash,
    p_label: input.label,
    p_max_uses: input.maxUses,
    p_expires_at: input.expiresAt
  });
  throwIfError(error, "school setup completion");
  const row = Array.isArray(data) ? data[0] : data;
  return row ? {
    registrationId: row.registration_id,
    schoolName: row.school_name,
    clubName: row.club_name,
    source: row.source,
    inviteId: row.invite_code_id,
    maxUses: row.max_uses,
    expiresAt: row.expires_at
  } : null;
}
async function inspectSchoolSetup(input) {
  const { data, error } = await getSupabaseAdmin().rpc("matti_get_school_setup_info", {
    p_challenge_id: input.challengeId,
    p_token_hash: input.setupTokenHash
  });
  throwIfError(error, "school setup token inspection");
  const row = Array.isArray(data) ? data[0] : data;
  return row ? { schoolName: row.school_name, clubName: row.club_name, source: row.source } : null;
}
async function requestSchoolManagement(input) {
  const { data, error } = await getSupabaseAdmin().rpc("matti_request_school_management", {
    p_school_name: input.schoolName,
    p_email: input.email,
    p_challenge_id: input.challengeId,
    p_token_hash: input.tokenHash,
    p_expires_at: input.expiresAt
  });
  throwIfError(error, "school management token request");
  return Array.isArray(data) ? data[0] : data;
}
async function manageSchool(input) {
  const { data, error } = await getSupabaseAdmin().rpc("matti_manage_school", {
    p_challenge_id: input.challengeId,
    p_token_hash: input.tokenHash,
    p_action: input.action,
    p_passphrase_hash: input.passphraseHash,
    p_invite_code_hash: input.inviteCodeHash,
    p_label: input.label,
    p_max_uses: input.maxUses,
    p_expires_at: input.expiresAt
  });
  throwIfError(error, "school management operation");
  const row = Array.isArray(data) ? data[0] : data;
  return { status: row?.result || "invalid", inviteId: row?.created_invite_id || null };
}
async function claimSupabaseSchoolRegistration(input) {
  const { data, error } = await getSupabaseAdmin().rpc("matti_claim_school_registration", {
    p_registration_id: input.registrationId,
    p_token_hash: input.setupTokenHash,
    p_expires_at: input.expiresAt,
    p_decided_by: input.decidedBy,
    p_setup_token_id: input.setupTokenId
  });
  throwIfError(error, "school registration approval");
  return Array.isArray(data) ? data[0] : data;
}
async function updateSchoolRegistrationNotificationStatus(registrationId, status) {
  const { data, error } = await getSupabaseAdmin().from("matti_school_registrations").update({ notification_status: status }).eq("id", registrationId).eq("status", "approved").select("id").maybeSingle();
  throwIfError(error, "school registration notification status update");
  if (!data) throw new Error("Supabase school registration notification status update failed: registration not found.");
}
var ROOM_PATROL_INTERVAL_MS = 15 * 6e4;

// server/school-setup.ts
var SCHOOL_SETUP_TOKEN_TTL_MS = 24 * 60 * 60 * 1e3;
var SCHOOL_MANAGEMENT_TOKEN_TTL_MS = 20 * 60 * 1e3;
function schoolSetupTokenExpiry(now = /* @__PURE__ */ new Date()) {
  return new Date(now.getTime() + SCHOOL_SETUP_TOKEN_TTL_MS).toISOString();
}
var defaultApprovalDependencies = {
  claim: claimSupabaseSchoolRegistration,
  sendEmail: (application, setupUrl, expiresAt) => sendSchoolApprovalEmails(application, setupUrl, expiresAt),
  updateNotificationStatus: updateSchoolRegistrationNotificationStatus,
  environment: process.env,
  now: () => /* @__PURE__ */ new Date()
};
function schoolSetupUrl(token, challengeId, mode, source, environment) {
  const configuredUrl = environment.MATTI_APP_URL;
  if (!configuredUrl) throw new Error("MATTI_APP_URL must be configured to send school setup emails.");
  const appUrl = new URL(configuredUrl);
  if (appUrl.protocol !== "https:" && !(appUrl.protocol === "http:" && ["localhost", "127.0.0.1"].includes(appUrl.hostname))) {
    throw new Error("MATTI_APP_URL must use HTTPS outside local development.");
  }
  const setupUrl = new URL(source === "tutti" && mode === "initialize" ? "/setup-passphrase" : "/setup", appUrl);
  setupUrl.searchParams.set("token", token);
  setupUrl.searchParams.set("challenge", challengeId);
  if (mode === "manage") setupUrl.searchParams.set("manage", "1");
  return setupUrl.toString();
}
function isSchoolSetupEmailConfigured(environment = process.env) {
  if (!isSchoolApprovalEmailConfigured(environment)) return false;
  try {
    schoolSetupUrl("configuration-check", randomUUID2(), "initialize", "school", environment);
    return true;
  } catch {
    return false;
  }
}
async function approveSchoolRegistrationAndNotify(registrationId, decidedBy, dependencies = defaultApprovalDependencies) {
  const setupToken = randomBytes(32).toString("base64url");
  const setupTokenId = randomUUID2();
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
  const saveNotificationStatus = async (status) => {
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
var defaultSetupDependencies = {
  initialize: completeSchoolSetup,
  inspect: inspectSchoolSetup,
  requestManagement: requestSchoolManagement,
  manage: manageSchool,
  sendManagementEmail: (application, setupUrl, expiresAt) => sendSchoolManagementEmail(application, setupUrl, expiresAt),
  environment: process.env,
  now: () => /* @__PURE__ */ new Date()
};
function firstHeader(value) {
  return Array.isArray(value) ? value[0] : value;
}
function isTrustedOrigin(request, origin) {
  const configuredOrigins = (process.env.CLIENT_ORIGIN || "").split(",").map((item) => item.trim()).filter(Boolean);
  if (configuredOrigins.includes(origin)) return true;
  const host = (firstHeader(request.headers["x-forwarded-host"]) || firstHeader(request.headers.host))?.toLowerCase();
  if (!host) return false;
  try {
    const parsedOrigin = new URL(origin);
    const protocol = firstHeader(request.headers["x-forwarded-proto"])?.split(",")[0].trim() || (host.startsWith("localhost:") || host.startsWith("127.0.0.1:") ? "http" : "https");
    return parsedOrigin.host === host && parsedOrigin.protocol === `${protocol}:`;
  } catch {
    return false;
  }
}
function parseBody(body) {
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      return null;
    }
  }
  return body && typeof body === "object" && !Array.isArray(body) ? body : null;
}
function cleanPassphrase(value) {
  return typeof value === "string" && value.trim().length >= 16 && value.length <= 256 && !/[\u0000-\u001f\u007f]/u.test(value) ? value : null;
}
function getInviteOptions(data, now) {
  const maxUses = data.maxUses;
  const expiresInDays = data.expiresInDays;
  const label = typeof data.label === "string" ? data.label.trim() : "\u5B66\u6821\u62DB\u5F85";
  if (typeof maxUses !== "number" || !Number.isInteger(maxUses) || maxUses < 1 || maxUses > 1e4 || typeof expiresInDays !== "number" || !Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 365 || !label || label.length > 80 || /[\u0000-\u001f\u007f]/u.test(label)) return null;
  return {
    label,
    maxUses,
    expiresAt: new Date(now.getTime() + expiresInDays * 24 * 60 * 60 * 1e3).toISOString()
  };
}
function getTuttiInviteOptions(now) {
  return {
    label: "Tutti\u5C02\u7528\u62DB\u5F85\u30B3\u30FC\u30C9",
    maxUses: 1e4,
    expiresAt: new Date(now.getTime() + 3650 * 24 * 60 * 60 * 1e3).toISOString()
  };
}
async function schoolSetupHandler(request, response, dependencies = defaultSetupDependencies) {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Referrer-Policy", "no-referrer");
  const origin = firstHeader(request.headers.origin);
  if (origin && !isTrustedOrigin(request, origin)) {
    response.status(403).json({ error: "\u3053\u306E\u63A5\u7D9A\u5143\u304B\u3089\u306F\u767B\u9332\u3067\u304D\u307E\u305B\u3093\u3002" });
    return;
  }
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    response.status(405).json({ error: "POST\u3067\u9001\u4FE1\u3057\u3066\u304F\u3060\u3055\u3044\u3002" });
    return;
  }
  const data = parseBody(request.body);
  if (!data) {
    response.status(400).json({ error: "\u5165\u529B\u5185\u5BB9\u3092\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044\u3002" });
    return;
  }
  const operation = data.operation;
  if (operation === "inspect") {
    const setupToken2 = typeof data.setupToken === "string" ? data.setupToken : "";
    const challengeId2 = typeof data.challengeId === "string" ? data.challengeId : null;
    if (!/^[A-Za-z0-9_-]{43}$/u.test(setupToken2) || challengeId2 !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(challengeId2)) {
      response.status(400).json({ error: "\u5C02\u7528URL\u3092\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044\u3002" });
      return;
    }
    try {
      const setupInfo = await dependencies.inspect({ challengeId: challengeId2, setupTokenHash: hashInviteCode(setupToken2) });
      if (!setupInfo || setupInfo.source !== "tutti") {
        response.status(403).json({ error: "\u5C02\u7528URL\u306F\u7121\u52B9\u304B\u3001\u671F\u9650\u5207\u308C\u3001\u307E\u305F\u306F\u4F7F\u7528\u6E08\u307F\u3067\u3059\u3002" });
        return;
      }
      response.status(200).json({ ok: true, ...setupInfo });
    } catch (error) {
      console.error("School setup token inspection failed", error);
      response.status(503).json({ error: "\u7533\u8ACB\u5185\u5BB9\u3092\u78BA\u8A8D\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F\u3002\u6642\u9593\u3092\u304A\u3044\u3066\u518D\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002" });
    }
    return;
  }
  if (operation === "request") {
    const schoolName = typeof data.schoolName === "string" ? data.schoolName.trim() : "";
    const email = typeof data.email === "string" ? data.email.trim() : "";
    if (!schoolName || schoolName.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) || email.length > 254) {
      response.status(400).json({ error: "\u5B66\u6821\u540D\u3068\u767B\u9332\u30E1\u30FC\u30EB\u30A2\u30C9\u30EC\u30B9\u3092\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044\u3002" });
      return;
    }
    const token = randomBytes(32).toString("base64url");
    const challengeId2 = randomUUID2();
    const expiresAt = new Date(dependencies.now().getTime() + SCHOOL_MANAGEMENT_TOKEN_TTL_MS).toISOString();
    try {
      const application = await dependencies.requestManagement({
        schoolName,
        email,
        challengeId: challengeId2,
        tokenHash: hashInviteCode(token),
        expiresAt
      });
      if (application && isSchoolSetupEmailConfigured(dependencies.environment)) {
        const setupUrl = schoolSetupUrl(token, challengeId2, "manage", application.source, dependencies.environment);
        try {
          await dependencies.sendManagementEmail(application, setupUrl, expiresAt);
        } catch (error) {
          console.error("School management email delivery failed", error);
        }
      }
      response.status(202).json({ ok: true, message: "\u767B\u9332\u60C5\u5831\u304C\u4E00\u81F4\u3059\u308B\u5834\u5408\u3001\u30E1\u30FC\u30EB\u306B\u7BA1\u7406\u7528\u30EA\u30F3\u30AF\u3092\u9001\u4FE1\u3057\u307E\u3057\u305F\u3002" });
    } catch (error) {
      console.error("School management link request failed", error);
      response.status(202).json({ ok: true, message: "\u767B\u9332\u60C5\u5831\u304C\u4E00\u81F4\u3059\u308B\u5834\u5408\u3001\u30E1\u30FC\u30EB\u306B\u7BA1\u7406\u7528\u30EA\u30F3\u30AF\u3092\u9001\u4FE1\u3057\u307E\u3057\u305F\u3002" });
    }
    return;
  }
  if (operation === "manage") {
    const challengeId2 = typeof data.challengeId === "string" ? data.challengeId : "";
    const token = typeof data.token === "string" ? data.token : "";
    const action = data.action;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(challengeId2) || !token || token.length > 256 || !["rotate", "change_passphrase"].includes(String(action))) {
      response.status(400).json({ error: "\u7BA1\u7406\u30EA\u30F3\u30AF\u307E\u305F\u306F\u5165\u529B\u5185\u5BB9\u3092\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044\u3002" });
      return;
    }
    const selectedAction = action;
    if (selectedAction === "rotate" && data.confirmRotation !== true) {
      response.status(400).json({ error: "\u73FE\u5728\u306E\u62DB\u5F85\u30B3\u30FC\u30C9\u304C\u7121\u52B9\u306B\u306A\u308B\u3053\u3068\u3092\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044\u3002" });
      return;
    }
    const needsPassphrase = selectedAction !== "rotate";
    const passphrase2 = needsPassphrase ? cleanPassphrase(data.passphrase) : null;
    if (needsPassphrase && (!passphrase2 || data.passphraseConfirm !== passphrase2)) {
      response.status(400).json({ error: "\u5408\u8A00\u8449\u306F16\u301C256\u6587\u5B57\u3067\u5165\u529B\u3057\u3001\u78BA\u8A8D\u6B04\u3068\u4E00\u81F4\u3055\u305B\u3066\u304F\u3060\u3055\u3044\u3002" });
      return;
    }
    const inviteOptions2 = selectedAction === "change_passphrase" ? { label: "\u5B66\u6821\u62DB\u5F85", maxUses: 1, expiresAt: dependencies.now().toISOString() } : getInviteOptions(data, dependencies.now());
    if (!inviteOptions2) {
      response.status(400).json({ error: "\u62DB\u5F85\u30B3\u30FC\u30C9\u306E\u5229\u7528\u56DE\u6570\u3068\u6709\u52B9\u671F\u9650\u3092\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044\u3002" });
      return;
    }
    const code2 = selectedAction === "change_passphrase" ? null : generateInviteCode();
    try {
      const result = await dependencies.manage({
        challengeId: challengeId2,
        tokenHash: hashInviteCode(token),
        action: selectedAction,
        passphraseHash: passphrase2 ? createPassphraseHash(passphrase2) : null,
        inviteCodeHash: code2 ? hashInviteCode(code2) : null,
        ...inviteOptions2
      });
      if (result.status === "invalid") {
        response.status(403).json({ error: "\u7BA1\u7406\u30EA\u30F3\u30AF\u304C\u7121\u52B9\u30FB\u671F\u9650\u5207\u308C\u3001\u307E\u305F\u306F\u4F7F\u7528\u6E08\u307F\u3067\u3059\u3002" });
        return;
      }
      if (result.status === "limit") {
        response.status(429).json({ error: "\u62DB\u5F85\u30B3\u30FC\u30C9\u306E\u767A\u884C\u4E0A\u9650\u306B\u9054\u3057\u307E\u3057\u305F\u3002\u6642\u9593\u3092\u304A\u3044\u3066\u518D\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002" });
        return;
      }
      response.status(code2 ? 201 : 200).json({
        ok: true,
        ...code2 ? { inviteCode: code2, expiresAt: inviteOptions2.expiresAt, maxUses: inviteOptions2.maxUses } : {}
      });
    } catch (error) {
      console.error("School management operation failed", error);
      response.status(503).json({ error: "\u5B66\u6821\u8A2D\u5B9A\u3092\u66F4\u65B0\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F\u3002\u6642\u9593\u3092\u304A\u3044\u3066\u518D\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002" });
    }
    return;
  }
  const setupToken = typeof data.setupToken === "string" ? data.setupToken : "";
  const challengeId = typeof data.challengeId === "string" ? data.challengeId : null;
  const passphrase = cleanPassphrase(data.passphrase);
  if (!/^[A-Za-z0-9_-]{43}$/u.test(setupToken) || challengeId !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(challengeId) || !passphrase || data.passphraseConfirm !== passphrase) {
    response.status(400).json({ error: "\u5C02\u7528URL\u3068\u5408\u8A00\u8449\u3092\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044\u3002" });
    return;
  }
  const inviteOptions = data.tuttiSetup === true ? getTuttiInviteOptions(dependencies.now()) : getInviteOptions(data, dependencies.now());
  if (!inviteOptions) {
    response.status(400).json({ error: "\u62DB\u5F85\u30B3\u30FC\u30C9\u306E\u5229\u7528\u56DE\u6570\u3068\u6709\u52B9\u671F\u9650\u3092\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044\u3002" });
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
      response.status(403).json({ error: "\u5C02\u7528URL\u306F\u7121\u52B9\u304B\u3001\u671F\u9650\u5207\u308C\u3001\u307E\u305F\u306F\u4F7F\u7528\u6E08\u307F\u3067\u3059\u3002" });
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
    response.status(503).json({ error: "\u5B66\u6821\u8A2D\u5B9A\u3092\u5B8C\u4E86\u3067\u304D\u307E\u305B\u3093\u3002\u6642\u9593\u3092\u304A\u3044\u3066\u518D\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002" });
  }
}
var school_setup_default = schoolSetupHandler;
export {
  SCHOOL_MANAGEMENT_TOKEN_TTL_MS,
  SCHOOL_SETUP_TOKEN_TTL_MS,
  approveSchoolRegistrationAndNotify,
  school_setup_default as default,
  isSchoolSetupEmailConfigured,
  schoolSetupHandler,
  schoolSetupTokenExpiry
};
