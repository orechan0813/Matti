import assert from "node:assert/strict";
import test from "node:test";
import { sendSchoolApprovalEmails, sendSchoolManagementEmail } from "./email.ts";
import type { SchoolApprovalEmailTargets } from "./supabase.ts";

const application: SchoolApprovalEmailTargets = {
  setup_token_id: "abcdefab-cdef-4abc-8def-abcdefabcdef",
  registration_id: "registration-id",
  school_name: "桜高校",
  club_name: "軽音楽部",
  source: "school",
  applicant_name: "山田 花子",
  applicant_email: "applicant@example.jp",
  advisor_email: "advisor@example.jp",
  tutti_admin_email: null
};

test("approval mail sends the same one-time setup URL to both recipients in one email request", async () => {
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const environment = Object.assign({}, process.env, {
    RESEND_API_KEY: "test-api-key",
    RESEND_FROM_EMAIL: "Matti <noreply@example.jp>"
  });
  await sendSchoolApprovalEmails(
    application,
    "https://matti.example/setup?token=one-time-token&challenge=abcdefab-cdef-4abc-8def-abcdefabcdef",
    "2026-12-31T04:00:00.000Z",
    environment,
    async (input, init) => {
      requests.push({ url: String(input), init });
      return new Response(null, { status: 202 });
    }
  );

  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "https://api.resend.com/emails");
  assert.deepEqual(JSON.parse(String(requests[0].init?.body)).to, [
    "applicant@example.jp",
    "advisor@example.jp"
  ]);
  assert.equal(new Headers(requests[0].init?.headers).get("authorization"), "Bearer test-api-key");
  const body = JSON.parse(String(requests[0].init?.body)) as { text: string };
  assert.match(body.text, /https:\/\/matti\.example\/setup\?token=one-time-token&challenge=/u);
  assert.match(body.text, /1回のみ使用/u);
  assert.match(body.text, /招待コード/u);
  assert.match(body.text, /合言葉/u);
});

test("Tutti approval email goes only to the registered manager and uses the dedicated URL", async () => {
  let requestBody = "";
  await sendSchoolApprovalEmails({
    ...application,
    source: "tutti",
    tutti_admin_email: "tutti-admin@example.jp"
  }, "https://matti.example/setup-passphrase?token=one-time-token", "2026-12-31T04:00:00.000Z", {
    RESEND_API_KEY: "test-api-key",
    RESEND_FROM_EMAIL: "noreply@example.jp"
  }, async (_input, init) => {
    requestBody = String(init?.body);
    return new Response(null, { status: 202 });
  });
  const body = JSON.parse(requestBody) as { to: string[]; subject: string; text: string };
  assert.deepEqual(body.to, ["tutti-admin@example.jp"]);
  assert.match(body.subject, /Tutti登録申請/u);
  assert.match(body.text, /setup-passphrase/u);
  assert.match(body.text, /Tutti専用招待コード/u);
});

test("approval mail fails explicitly when Resend is not configured or rejects a send", async () => {
  await assert.rejects(
    sendSchoolApprovalEmails(application, "https://matti.example/setup?token=x", new Date().toISOString(), {}),
    /RESEND_API_KEY and RESEND_FROM_EMAIL/u
  );
  await assert.rejects(
    sendSchoolApprovalEmails(
      application,
      "https://matti.example/setup?token=x",
      new Date().toISOString(),
      { RESEND_API_KEY: "test", RESEND_FROM_EMAIL: "noreply@example.jp" },
      async () => new Response(null, { status: 500 })
    ),
    /status 500/u
  );
});

test("school management email explains that rotating a code invalidates the old one", async () => {
  let requestBody = "";
  await sendSchoolManagementEmail(
    application,
    "https://matti.example/setup?manage=1&token=secret&challenge=challenge-id",
    "2026-12-30T04:20:00.000Z",
    { RESEND_API_KEY: "test", RESEND_FROM_EMAIL: "noreply@example.jp" },
    async (_input, init) => {
      requestBody = String(init?.body);
      return new Response(null, { status: 202 });
    }
  );
  const body = JSON.parse(requestBody) as { to: string[]; text: string };
  assert.deepEqual(body.to, ["applicant@example.jp", "advisor@example.jp"]);
  assert.match(body.text, /以前のコードはすぐに無効/u);
  assert.match(body.text, /ワンタイムURL/u);
  assert.doesNotMatch(body.text, /パスワードを入力|メールパスワード/u);
});
