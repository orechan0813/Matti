import assert from "node:assert/strict";
import test from "node:test";
import { sendSchoolApprovalEmails } from "./email.ts";
import type { SchoolApprovalEmailTargets } from "./supabase.ts";

const application: SchoolApprovalEmailTargets = {
  registration_id: "registration-id",
  school_name: "桜高校",
  applicant_name: "山田 花子",
  applicant_email: "applicant@example.jp",
  advisor_email: "advisor@example.jp"
};

test("approval mail sends the same one-time setup URL to both recipients in one email request", async () => {
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const environment = Object.assign({}, process.env, {
    RESEND_API_KEY: "test-api-key",
    RESEND_FROM_EMAIL: "Matti <noreply@example.jp>"
  });
  await sendSchoolApprovalEmails(
    application,
    "https://matti.example/setup?token=one-time-token",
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
  assert.match(body.text, /https:\/\/matti\.example\/setup\?token=one-time-token/u);
  assert.match(body.text, /1回のみ使用/u);
  assert.doesNotMatch(body.text, /招待コード|合言葉/u);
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
