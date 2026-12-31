import type { CafeTable } from "./types";

const SUMMARY_LIMIT = 30;

export function getTableTopicSummary(table: CafeTable): string {
  const topic = table.currentTopic?.trim();
  if (topic) return Array.from(topic).slice(0, SUMMARY_LIMIT).join("");

  const prefix = "『";
  const suffix = "』について募集中！";
  const question = table.poll.question.replace(/[?？!！。]+$/u, "").trim();
  const questionCharacters = Array.from(question);
  const maxQuestionLength = SUMMARY_LIMIT - Array.from(prefix + suffix).length;
  const truncated = questionCharacters.length > maxQuestionLength;
  const shortQuestion = questionCharacters
    .slice(0, maxQuestionLength - (truncated ? 1 : 0))
    .join("");
  return `${prefix}${shortQuestion}${truncated ? "…" : ""}${suffix}`;
}
