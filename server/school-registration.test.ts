import assert from "node:assert/strict";
import test from "node:test";
import {
  createSchoolRegistrationWebhookBody,
  parseSchoolRegistration
} from "./school-registration.ts";

const validApplication = {
  schoolName: "  桜高校  ",
  clubName: "軽音楽部",
  applicantName: "山田 花子",
  applicantRole: "顧問",
  email: "teacher@example.jp",
  activityMemo: "週2回活動しています。"
};

test("school registration validates required fields and normalizes whitespace", () => {
  assert.deepEqual(parseSchoolRegistration(validApplication), {
    ...validApplication,
    schoolName: "桜高校"
  });
  assert.equal(parseSchoolRegistration({ ...validApplication, applicantRole: " " }), null);
  assert.equal(parseSchoolRegistration({ ...validApplication, email: "not-an-email" }), null);
});

test("school registration rejects oversized fields and invalid optional memo values", () => {
  assert.equal(parseSchoolRegistration({ ...validApplication, schoolName: "学".repeat(101) }), null);
  assert.equal(parseSchoolRegistration({ ...validApplication, activityMemo: "メ".repeat(1001) }), null);
  assert.equal(parseSchoolRegistration({ ...validApplication, activityMemo: 42 }), null);
  assert.equal(parseSchoolRegistration({ ...validApplication, applicantName: "name\nother" }), null);
});

test("Discord notification formats every field and disables mentions", () => {
  const application = parseSchoolRegistration({
    ...validApplication,
    schoolName: "軽音_*部* @everyone",
    activityMemo: "活動中\n次回ライブ予定"
  });
  assert.ok(application);
  const payload = createSchoolRegistrationWebhookBody(application);
  assert.deepEqual(payload.allowed_mentions, { parse: [] });
  assert.equal(payload.embeds[0].fields.length, 6);
  assert.equal(payload.embeds[0].fields[0].value, "軽音\\_\\*部\\* @everyone");
  assert.match(payload.embeds[0].fields[5].value, /次回ライブ予定/u);
});
