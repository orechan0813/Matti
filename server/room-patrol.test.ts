import assert from "node:assert/strict";
import test from "node:test";
import { runRoomPatrol, type RoomPatrolDependencies } from "./room-patrol.ts";

const webhookUrl = "https://discord.com/api/webhooks/123456789012345678/webhook-secret";
const now = new Date("2027-01-06T11:36:00.000Z");

function dependencies(overrides: Partial<RoomPatrolDependencies> = {}): RoomPatrolDependencies {
  return {
    environment: { DISCORD_WEBHOOK_URL: webhookUrl },
    now: () => now,
    emergencyClosed: () => false,
    alwaysOpen: () => false,
    getPresence: async () => [
      { school_name: "private-school", sitting_table_id: "table-1" },
      { school_name: "private-school", sitting_table_id: null }
    ],
    getOverrides: async () => [],
    getTopics: async () => [
      { id: "table-1", current_topic: "翔太の新曲", topic_updated_at: "2027-01-06T11:31:00.000Z" },
      { id: "table-2", current_topic: "contact@example.com", topic_updated_at: "2027-01-06T11:31:00.000Z" },
      { id: "table-3", current_topic: "前回営業日の話題", topic_updated_at: "2027-01-06T10:00:00.000Z" }
    ],
    intervalDue: async () => true,
    claimInterval: async () => true,
    updateInterval: async () => {},
    makeSummary: async () => "各テーブルで会話が続いています。",
    send: async () => {},
    ...overrides
  };
}

test("room patrol sends only aggregate counts and safe topics in a mention-safe embed", async () => {
  let payload: Parameters<RoomPatrolDependencies["send"]>[1] | undefined;
  let aiInput: Parameters<RoomPatrolDependencies["makeSummary"]>[0] | undefined;
  let claimedAt: Date | undefined;
  const updatedStatuses: Array<"sent" | "failed"> = [];

  const result = await runRoomPatrol(dependencies({
    claimInterval: async (date) => {
      claimedAt = date;
      return true;
    },
    makeSummary: async (input) => {
      aiInput = input;
      return "各テーブルで会話が続いています。";
    },
    send: async (_url, body) => {
      payload = body;
    },
    updateInterval: async (status) => {
      updatedStatuses.push(status);
    }
  }));

  assert.deepEqual(result, { sent: 1, skipped: "" });
  assert.equal(claimedAt?.toISOString(), now.toISOString());
  assert.deepEqual(updatedStatuses, ["sent"]);
  assert.ok(payload);
  assert.deepEqual(payload.allowed_mentions, { parse: [] });
  assert.match(payload.embeds[0].description, /2人がアクティブ/u);
  assert.equal(payload.embeds[0].fields[0].name, "窓ぎわ · 着席 1人");
  assert.equal(payload.embeds[0].fields[0].value, "曲・練習の話題");
  assert.equal(payload.embeds[0].fields[1].value, "安全な話題要約はありません。");
  assert.equal(JSON.stringify(payload).includes("private-school"), false);
  assert.equal(JSON.stringify(payload).includes("翔太"), false);
  assert.equal(JSON.stringify(payload).includes("contact@example.com"), false);
  assert.equal(JSON.stringify(payload).includes("webhook-secret"), false);
  assert.deepEqual(aiInput?.map((table) => table.topic), ["曲・練習の話題", null, null]);
});

test("room patrol never forwards free-form or identifying AI output", async () => {
  let serializedPayload = "";
  await runRoomPatrol(dependencies({
    makeSummary: async () => "山田さんの連絡先は09012345678です。",
    send: async (_url, payload) => {
      serializedPayload = JSON.stringify(payload);
    }
  }));

  assert.equal(serializedPayload.includes("山田"), false);
  assert.equal(serializedPayload.includes("09012345678"), false);
  assert.match(serializedPayload, /着席状況と登録済みの話題を確認しました/u);
});

test("room patrol skips closed, empty, not-due, and already-claimed intervals", async () => {
  let sends = 0;
  let presenceLoads = 0;
  const closed = await runRoomPatrol(dependencies({
    emergencyClosed: () => true,
    send: async () => { sends++; }
  }));
  const empty = await runRoomPatrol(dependencies({
    getPresence: async () => {
      presenceLoads++;
      return [];
    },
    send: async () => { sends++; }
  }));
  const notDue = await runRoomPatrol(dependencies({
    intervalDue: async () => false,
    send: async () => { sends++; }
  }));
  const claimed = await runRoomPatrol(dependencies({
    claimInterval: async () => false,
    send: async () => { sends++; }
  }));

  assert.equal(closed.skipped, "room_closed");
  assert.equal(empty.skipped, "no_active_users");
  assert.equal(notDue.skipped, "interval_not_elapsed");
  assert.equal(claimed.skipped, "interval_already_claimed");
  assert.equal(presenceLoads, 1);
  assert.equal(sends, 0);
});

test("active presence under a temporary opening is included", async () => {
  let sentActiveCount = 0;
  const result = await runRoomPatrol(dependencies({
    now: () => new Date("2027-01-06T11:46:00.000Z"),
    getOverrides: async () => [{
      target: "school:private-school",
      action: "open",
      startsAt: "2027-01-06T11:40:00.000Z",
      expiresAt: "2027-01-06T12:40:00.000Z"
    }],
    send: async (_url, payload) => {
      sentActiveCount = Number.parseInt(payload.embeds[0].description, 10);
    }
  }));

  assert.equal(result.sent, 1);
  assert.equal(sentActiveCount, 2);
});
