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
    source: application.source,
    school_name: application.schoolName,
    club_name: application.clubName,
    applicant_name: application.applicantName,
    applicant_role: application.applicantRole,
    applicant_email: application.email,
    advisor_email: application.advisorEmail,
    tutti_admin_email: application.tuttiAdminEmail || null,
    activity_memo: application.activityMemo
  }).select("id").single();
  throwIfError(error, "school registration insert");
  if (!data) throw new Error("Supabase school registration insert failed: no registration ID was returned.");
  return data.id;
}
var ROOM_PATROL_INTERVAL_MS = 15 * 6e4;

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
  const source = data.source === void 0 ? "school" : data.source;
  const schoolName = cleanRequired(data.schoolName, 100);
  const clubName = cleanRequired(data.clubName, 80);
  const activityMemo = data.activityMemo === void 0 ? "" : typeof data.activityMemo === "string" ? data.activityMemo.trim() : null;
  if (source === "tutti") {
    const tuttiAdminEmail = cleanRequired(data.tuttiAdminEmail, 254);
    if (!schoolName || !clubName || !tuttiAdminEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(tuttiAdminEmail) || activityMemo === null || activityMemo.length > 1e3 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(activityMemo)) {
      return null;
    }
    return {
      source,
      schoolName,
      clubName,
      applicantName: "Tutti\u7BA1\u7406\u8005",
      applicantRole: "Tutti\u7BA1\u7406\u8005",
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
  if (!schoolName || !clubName || !applicantName || !applicantRole || !email || !advisorEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(advisorEmail) || activityMemo === null || activityMemo.length > 1e3 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(activityMemo)) {
    return null;
  }
  return { source, schoolName, clubName, applicantName, applicantRole, email, advisorEmail, activityMemo };
}
function escapeDiscordMarkdown(value) {
  return value.replace(/([\\_*~`|>])/gu, "\\$1");
}
function truncateDiscordField(value, maxLength) {
  const characters = Array.from(value);
  return characters.length <= maxLength ? value : `${characters.slice(0, maxLength - 1).join("")}\u2026`;
}
function createSchoolRegistrationWebhookBody(application) {
  return {
    allowed_mentions: { parse: [] },
    embeds: [{
      title: "\u65B0\u898F\u5B66\u6821\u767B\u9332\u7533\u8ACB",
      color: 12751962,
      fields: [
        { name: "\u7533\u8ACB\u7A2E\u5225", value: application.source === "tutti" ? "Tutti\u9023\u643A" : "\u5B66\u6821\u767B\u9332", inline: true },
        { name: "\u5B66\u6821\u540D", value: escapeDiscordMarkdown(application.schoolName), inline: true },
        { name: "\u90E8\u6D3B\u540D", value: escapeDiscordMarkdown(application.clubName), inline: true },
        ...application.source === "tutti" ? [{ name: "Tutti\u7BA1\u7406\u8005\u30E1\u30FC\u30EB", value: escapeDiscordMarkdown(application.tuttiAdminEmail || application.email), inline: true }] : [
          { name: "\u7533\u8ACB\u8005", value: escapeDiscordMarkdown(application.applicantName), inline: true },
          { name: "\u5F79\u8077", value: escapeDiscordMarkdown(application.applicantRole), inline: true },
          { name: "\u9023\u7D61\u7528\u30E1\u30FC\u30EB", value: escapeDiscordMarkdown(application.email), inline: true },
          { name: "\u9867\u554F\u30E1\u30FC\u30EB", value: escapeDiscordMarkdown(application.advisorEmail), inline: true }
        ],
        {
          name: "\u6D3B\u52D5\u72B6\u6CC1\u30FB\u88DC\u8DB3\u30E1\u30E2",
          value: truncateDiscordField(escapeDiscordMarkdown(application.activityMemo || "\u8A18\u8F09\u306A\u3057"), 1024),
          inline: false
        }
      ],
      footer: { text: "Matti \u904B\u55B6\u7528\u30FB\u7533\u8ACB\u8005\u60C5\u5831\u3092\u542B\u307F\u307E\u3059" },
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    }]
  };
}
function createSchoolRegistrationBotMessage(application, registrationId) {
  const body = createSchoolRegistrationWebhookBody(application);
  return {
    ...body,
    components: [{
      type: 1,
      components: [
        {
          type: 2,
          style: 3,
          label: "\u2705 \u627F\u8A8D\u3057\u3066\u5408\u8A00\u8449\u8A2D\u5B9AURL\u3092\u767A\u884C",
          custom_id: `school-approve:${registrationId}`
        },
        {
          type: 2,
          style: 4,
          label: "\u274C \u5374\u4E0B\u3059\u308B",
          custom_id: `school-reject:${registrationId}`
        }
      ]
    }]
  };
}
async function forwardSchoolRegistration(application, registrationId, environment = process.env, send = fetch) {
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
      signal: AbortSignal.timeout(1e4)
    });
    return response.ok;
  } catch {
    return false;
  }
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
    response.status(503).json({ error: "\u7533\u8ACB\u3092\u4FDD\u5B58\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F\u3002\u6642\u9593\u3092\u304A\u3044\u3066\u518D\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002" });
    return;
  }
  response.status(201).json({ ok: true });
}
var school_registration_handler_default = schoolRegistrationHandler;
export {
  createSchoolRegistrationBotMessage,
  createSchoolRegistrationWebhookBody,
  school_registration_handler_default as default,
  forwardSchoolRegistration,
  parseSchoolRegistration,
  schoolRegistrationHandler
};
