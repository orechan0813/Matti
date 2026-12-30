export interface SchoolRegistration {
  schoolName: string;
  clubName: string;
  applicantName: string;
  applicantRole: string;
  email: string;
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
  const activityMemo = data.activityMemo === undefined
    ? ""
    : typeof data.activityMemo === "string" ? data.activityMemo.trim() : null;

  if (!schoolName || !clubName || !applicantName || !applicantRole || !email
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)
    || activityMemo === null || activityMemo.length > 1000
    || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(activityMemo)) {
    return null;
  }

  return { schoolName, clubName, applicantName, applicantRole, email, activityMemo };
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
