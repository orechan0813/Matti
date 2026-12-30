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
  application: Pick<SchoolApprovalEmailTargets, "school_name" | "applicant_name" | "applicant_email" | "advisor_email">,
  setupUrl: string,
  expiresAt: string,
  environment: NodeJS.ProcessEnv = process.env,
  send: typeof fetch = fetch
): Promise<void> {
  const { apiKey, from } = getResendConfiguration(environment);
  const recipients = [...new Map(
    [application.applicant_email, application.advisor_email].map((email) => [email.toLowerCase(), email])
  ).values()];
  const text = [
    `${application.school_name} の登録申請が承認されました。`,
    "",
    `申請者: ${application.applicant_name}`,
    `有効期限: ${new Date(expiresAt).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })}`,
    "",
    "次の専用URLからプロフィールを登録してください。このURLは1回のみ使用できます。",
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
      subject: "【Matti】学校登録申請が承認されました",
      text
    }),
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) {
    throw new Error(`Resend approval email request failed with status ${response.status}.`);
  }
}

export function isSchoolApprovalEmailConfigured(environment: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(environment.RESEND_API_KEY && environment.RESEND_FROM_EMAIL);
}
