import assert from "node:assert/strict";
import test from "node:test";
import { sendSchoolApprovalEmails } from "./email.ts";
import type { SchoolApprovalEmailTargets } from "./supabase.ts";

const application: SchoolApprovalEmailTargets = {
  registration_id: "registration-id",
  school_name: "桜高校",
  applicant_name: "山田 花子",
  applicant_email: "applicant@example.jp",
  advisor_email: "advisor@example.jp",
  invite_code_id: "invite-id"
};

test("approval mail sends the code and passphrase separately to both recipients", async () => {
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const environment = Object.assign({}, process.env, {
    RESEND_API_KEY: "test-api-key",
    RESEND_FROM_EMAIL: "Matti <noreply@example.jp>"
  });
  await sendSchoolApprovalEmails(
    application,
    "invite-code",
    "invite-passphrase",
    "2026-12-30T04:30:00.000Z",
    environment,
    async (input, init) => {
      requests.push({ url: String(input), init });
      return new Response(null, { status: 202 });
    }
  );

  assert.equal(requests.length, 2);
  assert.deepEqual(requests.map(({ init }) => JSON.parse(String(init?.body)).to), [
    ["applicant@example.jp"],
    ["advisor@example.jp"]
  ]);
  for (const { url, init } of requests) {
    assert.equal(url, "https://api.resend.com/emails");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer test-api-key");
    const body = JSON.parse(String(init?.body)) as { text: string };
    assert.match(body.text, /invite-code/u);
    assert.match(body.text, /invite-passphrase/u);
  }
});

test("approval mail fails explicitly when Resend is not configured or rejects a send", async () => {
  await assert.rejects(
    sendSchoolApprovalEmails(application, "code", "phrase", new Date().toISOString(), {}),
    /RESEND_API_KEY and RESEND_FROM_EMAIL/u
  );
  await assert.rejects(
    sendSchoolApprovalEmails(
      application,
      "code",
      "phrase",
      new Date().toISOString(),
      { RESEND_API_KEY: "test", RESEND_FROM_EMAIL: "noreply@example.jp" },
      async () => new Response(null, { status: 500 })
    ),
    /status 500/u
  );
});
