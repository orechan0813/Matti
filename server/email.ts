import type { SchoolApprovalEmailTargets } from "./supabase.ts";

interface ResendConfiguration {
  apiKey: string;
  from: string;
}

function getResendConfiguration(environment: NodeJS.ProcessEnv): ResendConfiguration {
  const apiKey = environment.RESEND_API_KEY;
  const from = environment.RESEND_FROM_EMAIL;
  if (!apiKey || !from) {
    throw new Error("RESEND_API_KEY and RESEND_FROM_EMAIL must be configured to send approval emails.");
  }
  return { apiKey, from };
}

export async function sendSchoolApprovalEmails(
  application: SchoolApprovalEmailTargets,
  inviteCode: string,
  passphrase: string,
  expiresAt: string,
  environment: NodeJS.ProcessEnv = process.env,
  send: typeof fetch = fetch
): Promise<void> {
  const { apiKey, from } = getResendConfiguration(environment);
  const recipients = [...new Set([application.applicant_email, application.advisor_email])];
  const text = [
    `${application.school_name} の登録申請が承認されました。`,
    "",
    `申請者: ${application.applicant_name}`,
    `招待コード: ${inviteCode}`,
    `部内合言葉: ${passphrase}`,
    `有効期限: ${new Date(expiresAt).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })}`,
    "",
    "有効期限内にMattiへアクセスし、招待コードと部内合言葉を入力してください。"
  ].join("\n");

  for (const to of recipients) {
    const response = await send("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject: "【Matti】学校登録申請が承認されました",
        text
      }),
      signal: AbortSignal.timeout(10_000)
    });
    if (!response.ok) {
      throw new Error(`Resend approval email request failed with status ${response.status}.`);
    }
  }
}

export function isSchoolApprovalEmailConfigured(environment: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(environment.RESEND_API_KEY && environment.RESEND_FROM_EMAIL);
}
