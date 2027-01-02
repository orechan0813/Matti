// server/discord-interactions.ts
import { createPublicKey, verify } from "node:crypto";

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
async function rejectSupabaseSchoolRegistration(registrationId, decidedBy) {
  const { data, error } = await getSupabaseAdmin().from("matti_school_registrations").update({
    status: "rejected",
    decided_at: (/* @__PURE__ */ new Date()).toISOString(),
    decided_by: decidedBy
  }).eq("id", registrationId).eq("status", "pending").select("id").maybeSingle();
  throwIfError(error, "school registration rejection");
  return Boolean(data);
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

// server/discord-interactions.ts
var ed25519SpkiPrefix = Buffer.from("302a300506032b6570032100", "hex");
var registrationIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
var defaultDependencies = {
  environment: process.env,
  approve: (registrationId) => approveSchoolRegistrationAndNotify(registrationId, null),
  reject: (registrationId) => rejectSupabaseSchoolRegistration(registrationId, null),
  send: fetch,
  now: Date.now
};
function firstHeader(value) {
  return Array.isArray(value) ? value[0] : value;
}
async function getRawBody(request) {
  if (Buffer.isBuffer(request.rawBody)) return request.rawBody;
  if (typeof request.rawBody === "string") return Buffer.from(request.rawBody);
  if (Buffer.isBuffer(request.body)) return request.body;
  if (typeof request.body === "string") return Buffer.from(request.body);
  if (!request[Symbol.asyncIterator]) return null;
  const chunks = [];
  let totalSize = 0;
  const stream = {
    [Symbol.asyncIterator]: () => request[Symbol.asyncIterator]()
  };
  for await (const chunk of stream) {
    totalSize += chunk.byteLength;
    if (totalSize > 64 * 1024) return null;
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
function verifyDiscordSignature(body, signature, timestamp, publicKeyHex, now) {
  if (!signature || !/^[0-9a-f]{128}$/iu.test(signature) || !timestamp || !/^\d{10,}$/u.test(timestamp) || !publicKeyHex || !/^[0-9a-f]{64}$/iu.test(publicKeyHex)) return false;
  const signedAt = Number(timestamp) * 1e3;
  if (!Number.isSafeInteger(signedAt) || Math.abs(now - signedAt) > 5 * 60 * 1e3) return false;
  try {
    const key = createPublicKey({
      key: Buffer.concat([ed25519SpkiPrefix, Buffer.from(publicKeyHex, "hex")]),
      format: "der",
      type: "spki"
    });
    return verify(null, Buffer.concat([Buffer.from(timestamp), body]), key, Buffer.from(signature, "hex"));
  } catch {
    return false;
  }
}
function interactionResponse(response, status, body) {
  response.status(status).json(body);
}
function ephemeralMessage(content) {
  return { type: 4, data: { content, flags: 64 } };
}
async function editOriginalMessage(interaction, environment, send, title) {
  const token = environment.DISCORD_BOT_TOKEN;
  const channelId = interaction.channel_id;
  const message = interaction.message;
  if (!token || !channelId || !message?.id) throw new Error("Discord message edit configuration is incomplete.");
  const originalEmbed = message.embeds?.[0] || {};
  const color = title.includes("\u627F\u8A8D\u6E08\u307F") ? 6465656 : title.includes("\u5374\u4E0B\u6E08\u307F") ? 12078147 : 12751962;
  const response = await send(`https://discord.com/api/v10/channels/${channelId}/messages/${message.id}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bot ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      allowed_mentions: { parse: [] },
      embeds: [{ ...originalEmbed, title, color }],
      components: []
    }),
    signal: AbortSignal.timeout(1e4)
  });
  if (!response.ok) throw new Error(`Discord message update failed with status ${response.status}.`);
}
async function discordInteractionsHandler(request, response, dependencies = defaultDependencies) {
  if (request.method !== "POST") {
    interactionResponse(response, 405, { error: "POST\u3067\u9001\u4FE1\u3057\u3066\u304F\u3060\u3055\u3044\u3002" });
    return;
  }
  const body = await getRawBody(request);
  if (!body || body.length > 64 * 1024) {
    interactionResponse(response, 400, { error: "Invalid request body." });
    return;
  }
  const validSignature = verifyDiscordSignature(
    body,
    firstHeader(request.headers["x-signature-ed25519"]),
    firstHeader(request.headers["x-signature-timestamp"]),
    dependencies.environment.DISCORD_PUBLIC_KEY,
    dependencies.now()
  );
  if (!validSignature) {
    interactionResponse(response, 401, { error: "Invalid Discord signature." });
    return;
  }
  let interaction;
  try {
    interaction = JSON.parse(body.toString("utf8"));
  } catch {
    interactionResponse(response, 400, { error: "Invalid Discord interaction." });
    return;
  }
  if (interaction.type === 1) {
    interactionResponse(response, 200, { type: 1 });
    return;
  }
  if (interaction.type !== 3) {
    interactionResponse(response, 400, ephemeralMessage("\u3053\u306E\u64CD\u4F5C\u306B\u306F\u5BFE\u5FDC\u3057\u3066\u3044\u307E\u305B\u3093\u3002"));
    return;
  }
  const environment = dependencies.environment;
  const userId = interaction.user?.id || interaction.member?.user?.id;
  const adminUserId = environment.DISCORD_ADMIN_USER_ID;
  if (!adminUserId || userId !== adminUserId) {
    interactionResponse(response, 200, ephemeralMessage("\u627F\u8A8D\u6A29\u9650\u304C\u3042\u308A\u307E\u305B\u3093\u3002"));
    return;
  }
  if (!environment.DISCORD_BOT_TOKEN || !environment.DISCORD_CHANNEL_ID || interaction.channel_id !== environment.DISCORD_CHANNEL_ID || !interaction.message?.id || !interaction.id || !interaction.token) {
    interactionResponse(response, 200, ephemeralMessage("\u7533\u8ACB\u901A\u77E5\u306E\u8A2D\u5B9A\u3092\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044\u3002"));
    return;
  }
  const customId = interaction.data?.custom_id || "";
  const match = /^school-(approve|reject):(.+)$/u.exec(customId);
  if (!match || !registrationIdPattern.test(match[2])) {
    interactionResponse(response, 200, ephemeralMessage("\u7533\u8ACBID\u3092\u78BA\u8A8D\u3067\u304D\u307E\u305B\u3093\u3002"));
    return;
  }
  if (!interaction.application_id) {
    interactionResponse(response, 200, ephemeralMessage("Discord\u30A2\u30D7\u30EA\u306E\u8A2D\u5B9A\u3092\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044\u3002"));
    return;
  }
  try {
    const callback = await dependencies.send(
      `https://discord.com/api/v10/interactions/${interaction.id}/${interaction.token}/callback`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: 6 }),
        signal: AbortSignal.timeout(2500)
      }
    );
    if (!callback.ok) throw new Error(`Discord interaction defer failed with status ${callback.status}.`);
  } catch (error) {
    console.error("Discord school approval acknowledgement failed", error);
    interactionResponse(response, 503, { error: "Discord\u306E\u64CD\u4F5C\u3092\u53D7\u3051\u4ED8\u3051\u3089\u308C\u307E\u305B\u3093\u3067\u3057\u305F\u3002" });
    return;
  }
  try {
    if (match[1] === "reject") {
      const rejected = await dependencies.reject(match[2]);
      await editOriginalMessageSafely(
        interaction,
        environment,
        dependencies.send,
        rejected ? "\u5B66\u6821\u767B\u9332\u7533\u8ACB - \u5374\u4E0B\u6E08\u307F" : "\u5B66\u6821\u767B\u9332\u7533\u8ACB - \u5BFE\u5FDC\u6E08\u307F"
      );
      await sendEphemeralFollowupSafely(
        interaction,
        dependencies.send,
        rejected ? "\u7533\u8ACB\u3092\u5374\u4E0B\u3057\u307E\u3057\u305F\u3002" : "\u7533\u8ACB\u306F\u672A\u5BFE\u5FDC\u3067\u306F\u306A\u3044\u304B\u3001\u3059\u3067\u306B\u51E6\u7406\u3055\u308C\u3066\u3044\u307E\u3059\u3002"
      );
    } else {
      const approved = await dependencies.approve(match[2]);
      await editOriginalMessageSafely(
        interaction,
        environment,
        dependencies.send,
        approved ? "\u5B66\u6821\u767B\u9332\u7533\u8ACB - \u627F\u8A8D\u6E08\u307F" : "\u5B66\u6821\u767B\u9332\u7533\u8ACB - \u5BFE\u5FDC\u6E08\u307F"
      );
      if (approved) {
        const mailStatus = approved.emailStatus === "sent" ? "\u767B\u9332\u5148\u30E1\u30FC\u30EB\u30A2\u30C9\u30EC\u30B9\u3078\u8A2D\u5B9AURL\u3092\u9001\u4FE1\u3057\u307E\u3057\u305F\u3002" : approved.emailStatus === "failed" ? "\u30E1\u30FC\u30EB\u9001\u4FE1\u306B\u5931\u6557\u3057\u307E\u3057\u305F\u3002\u6B21\u306EURL\u3092\u7BA1\u7406\u8005\u3078\u624B\u52D5\u3067\u9001\u3063\u3066\u304F\u3060\u3055\u3044\u3002" : "\u30E1\u30FC\u30EB\u8A2D\u5B9A\u304C\u306A\u3044\u305F\u3081\u3001\u6B21\u306EURL\u3092\u7BA1\u7406\u8005\u3078\u624B\u52D5\u3067\u9001\u3063\u3066\u304F\u3060\u3055\u3044\u3002";
        await sendEphemeralFollowupSafely(
          interaction,
          dependencies.send,
          `\u7533\u8ACB\u3092\u627F\u8A8D\u3057\u307E\u3057\u305F\u3002${mailStatus}
${approved.setupUrl}`
        );
      } else {
        await sendEphemeralFollowupSafely(interaction, dependencies.send, "\u7533\u8ACB\u306F\u672A\u5BFE\u5FDC\u3067\u306F\u306A\u3044\u304B\u3001\u3059\u3067\u306B\u51E6\u7406\u3055\u308C\u3066\u3044\u307E\u3059\u3002");
      }
    }
  } catch (error) {
    console.error("Discord school registration approval failed", error);
    await sendEphemeralFollowupSafely(interaction, dependencies.send, "\u7533\u8ACB\u3092\u51E6\u7406\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F\u3002\u8A2D\u5B9A\u3092\u78BA\u8A8D\u3057\u3066\u304B\u3089\u518D\u8A66\u884C\u3057\u3066\u304F\u3060\u3055\u3044\u3002");
  }
  interactionResponse(response, 200, { ok: true });
}
async function sendEphemeralFollowup(interaction, send, content) {
  if (!interaction.application_id || !interaction.token) throw new Error("Discord interaction follow-up configuration is incomplete.");
  const response = await send(`https://discord.com/api/v10/webhooks/${interaction.application_id}/${interaction.token}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content, flags: 64, allowed_mentions: { parse: [] } }),
    signal: AbortSignal.timeout(1e4)
  });
  if (!response.ok) throw new Error(`Discord interaction follow-up failed with status ${response.status}.`);
}
async function sendEphemeralFollowupSafely(interaction, send, content) {
  try {
    await sendEphemeralFollowup(interaction, send, content);
  } catch (error) {
    console.error("Discord school registration result could not be sent", error);
  }
}
async function editOriginalMessageSafely(interaction, environment, send, title) {
  try {
    await editOriginalMessage(interaction, environment, send, title);
  } catch (error) {
    console.error("Discord school registration message could not be updated", error);
  }
}
var config = { api: { bodyParser: false } };
var discord_interactions_default = discordInteractionsHandler;
export {
  config,
  discord_interactions_default as default,
  discordInteractionsHandler
};
