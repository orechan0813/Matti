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
async function persistSchoolRegistration(application) {
  const { data, error } = await getSupabaseAdmin().from("matti_school_registrations").insert({
    school_name: application.schoolName,
    club_name: application.clubName,
    applicant_name: application.applicantName,
    applicant_role: application.applicantRole,
    applicant_email: application.email,
    advisor_email: application.advisorEmail,
    activity_memo: application.activityMemo
  }).select("id").single();
  throwIfError(error, "school registration insert");
  if (!data) throw new Error("Supabase school registration insert failed: no registration ID was returned.");
  return data.id;
}

// server/school-registration-handler.ts
function cleanRequired(value, maxLength) {
  if (typeof value !== "string") return null;
  const cleaned = value.trim();
  if (!cleaned || cleaned.length > maxLength || /[\u0000-\u001f\u007f]/u.test(cleaned)) return null;
  return cleaned;
}
function parseSchoolRegistration(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const data = input;
  const schoolName = cleanRequired(data.schoolName, 100);
  const clubName = cleanRequired(data.clubName, 80);
  const applicantName = cleanRequired(data.applicantName, 80);
  const applicantRole = cleanRequired(data.applicantRole, 40);
  const email = cleanRequired(data.email, 254);
  const advisorEmail = cleanRequired(data.advisorEmail, 254);
  const activityMemo = data.activityMemo === void 0 ? "" : typeof data.activityMemo === "string" ? data.activityMemo.trim() : null;
  if (!schoolName || !clubName || !applicantName || !applicantRole || !email || !advisorEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(advisorEmail) || activityMemo === null || activityMemo.length > 1e3 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(activityMemo)) {
    return null;
  }
  return { schoolName, clubName, applicantName, applicantRole, email, advisorEmail, activityMemo };
}
function escapeDiscordMarkdown(value) {
  return value.replace(/([\\_*~`|>])/gu, "\\$1");
}
function createSchoolRegistrationWebhookBody(application) {
  return {
    allowed_mentions: { parse: [] },
    embeds: [{
      title: "\u65B0\u898F\u5B66\u6821\u767B\u9332\u7533\u8ACB",
      color: 12751962,
      fields: [
        { name: "\u5B66\u6821\u540D", value: escapeDiscordMarkdown(application.schoolName), inline: true },
        { name: "\u90E8\u6D3B\u540D", value: escapeDiscordMarkdown(application.clubName), inline: true },
        { name: "\u7533\u8ACB\u8005", value: escapeDiscordMarkdown(application.applicantName), inline: true },
        { name: "\u5F79\u8077", value: escapeDiscordMarkdown(application.applicantRole), inline: true },
        { name: "\u9023\u7D61\u7528\u30E1\u30FC\u30EB", value: escapeDiscordMarkdown(application.email), inline: true },
        { name: "\u9867\u554F\u30E1\u30FC\u30EB", value: escapeDiscordMarkdown(application.advisorEmail), inline: true },
        { name: "\u6D3B\u52D5\u72B6\u6CC1\u30FB\u88DC\u8DB3\u30E1\u30E2", value: escapeDiscordMarkdown(application.activityMemo || "\u8A18\u8F09\u306A\u3057"), inline: false }
      ],
      footer: { text: "Matti \u904B\u55B6\u7528\u30FB\u7533\u8ACB\u8005\u60C5\u5831\u3092\u542B\u307F\u307E\u3059" },
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    }]
  };
}
async function forwardSchoolRegistration(application, webhookUrl) {
  try {
    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(createSchoolRegistrationWebhookBody(application)),
      signal: AbortSignal.timeout(1e4)
    });
    return response.ok;
  } catch {
    return false;
  }
}
var SCHOOL_APPROVAL_INVITE_MAX_USES = 25;
var SCHOOL_APPROVAL_INVITE_TTL_MS = 30 * 60 * 1e3;
function schoolApprovalInviteExpiry(now = /* @__PURE__ */ new Date()) {
  return new Date(now.getTime() + SCHOOL_APPROVAL_INVITE_TTL_MS).toISOString();
}
var defaultDependencies = {
  persist: persistSchoolRegistration,
  notifyDiscord: forwardSchoolRegistration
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
    const forwardedProtocol = firstHeader(request.headers["x-forwarded-proto"])?.split(",")[0].trim();
    const expectedProtocol = forwardedProtocol ? `${forwardedProtocol}:` : host.startsWith("localhost:") || host.startsWith("127.0.0.1:") ? "http:" : "https:";
    return parsedOrigin.host === host && parsedOrigin.protocol === expectedProtocol;
  } catch {
    return false;
  }
}
function parseRequestBody(body) {
  if (typeof body !== "string") return body;
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}
async function schoolRegistrationHandler(request, response, dependencies = defaultDependencies) {
  const origin = firstHeader(request.headers.origin);
  const trustedOrigin = !origin || isTrustedOrigin(request, origin);
  if (origin && trustedOrigin) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Vary", "Origin");
  }
  if (request.method === "OPTIONS") {
    if (!trustedOrigin) {
      response.status(403).json({ error: "\u3053\u306E\u63A5\u7D9A\u5143\u304B\u3089\u306F\u7533\u8ACB\u3067\u304D\u307E\u305B\u3093\u3002" });
      return;
    }
    response.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    response.setHeader("Access-Control-Max-Age", "86400");
    response.status(204).end();
    return;
  }
  if (!trustedOrigin) {
    response.status(403).json({ error: "\u3053\u306E\u63A5\u7D9A\u5143\u304B\u3089\u306F\u7533\u8ACB\u3067\u304D\u307E\u305B\u3093\u3002" });
    return;
  }
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST, OPTIONS");
    response.status(405).json({ error: "POST\u3067\u9001\u4FE1\u3057\u3066\u304F\u3060\u3055\u3044\u3002" });
    return;
  }
  const application = parseSchoolRegistration(parseRequestBody(request.body));
  if (!application) {
    response.status(400).json({ error: "\u5165\u529B\u5185\u5BB9\u3092\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044\u3002\u5FC5\u9808\u9805\u76EE\u30FB\u6587\u5B57\u6570\u30FB\u30E1\u30FC\u30EB\u30A2\u30C9\u30EC\u30B9\u3092\u3054\u78BA\u8A8D\u304F\u3060\u3055\u3044\u3002" });
    return;
  }
  try {
    await dependencies.persist(application);
  } catch (error) {
    console.error("Vercel school registration persistence failed.", error);
    response.status(503).json({ error: "\u7533\u8ACB\u3092\u4FDD\u5B58\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F\u3002\u6642\u9593\u3092\u304A\u3044\u3066\u518D\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002" });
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
var school_registration_handler_default = schoolRegistrationHandler;
export {
  SCHOOL_APPROVAL_INVITE_MAX_USES,
  SCHOOL_APPROVAL_INVITE_TTL_MS,
  createSchoolRegistrationWebhookBody,
  school_registration_handler_default as default,
  forwardSchoolRegistration,
  parseSchoolRegistration,
  schoolApprovalInviteExpiry,
  schoolRegistrationHandler
};
