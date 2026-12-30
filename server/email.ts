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
    "次の専用URLから学校の合言葉を設定し、最初の招待コードを発行してください。このURLは1回のみ使用できます。",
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

export async function sendSchoolManagementEmail(
  application: Pick<SchoolApprovalEmailTargets, "school_name" | "applicant_email" | "advisor_email">,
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
    `${application.school_name} の招待コード管理リクエストを受け付けました。`,
    "",
    "次のワンタイムURLから合言葉の変更または招待コードの再発行を行えます。",
    "招待コードを再発行すると、以前のコードはすぐに無効になります。",
    `有効期限: ${new Date(expiresAt).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })}`,
    "この操作に心当たりがない場合は、このメールを無視してください。",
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
      subject: "【Matti】学校の招待コード管理リンク",
      text
    }),
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) {
    throw new Error(`Resend school management email request failed with status ${response.status}.`);
  }
}

export function isSchoolApprovalEmailConfigured(environment: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(environment.RESEND_API_KEY && environment.RESEND_FROM_EMAIL);
}
