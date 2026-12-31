import assert from "node:assert/strict";
import test from "node:test";
import { getTableTopicSummary } from "../src/room-topic.ts";
import type { CafeTable } from "../src/types.ts";

function table(currentTopic: string | null, question: string): CafeTable {
  return {
    id: "test-table",
    name: "hidden table name",
    x: 0,
    y: 0,
    currentTopic,
    poll: { question, options: ["はい", "いいえ"], votes: [0, 0] }
  };
}

test("topic bubbles prefer the conversation summary and cap it at 30 characters", () => {
  const summary = getTableTopicSummary(table("  おすすめの歪みエフェクターで盛り上がってるよ  ", "どっち？"));
  assert.equal(summary, "おすすめの歪みエフェクターで盛り上がってるよ");
  assert.equal(Array.from(getTableTopicSummary(table("あ".repeat(35), "どっち？"))).length, 30);
});

test("topic bubble fallback uses a short poll prompt", () => {
  const summary = getTableTopicSummary(table(null, "次にコピーするなら？"));
  assert.match(summary, /次にコピーするなら/);
  assert.match(summary, /募集中/u);
  assert.ok(Array.from(summary).length <= 30);
});
