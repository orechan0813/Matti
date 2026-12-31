import { createHash, randomUUID } from "node:crypto";
import type { BoardPost, ChatMessage, Report, User } from "../src/types.ts";

export interface TableRecord {
  id: string;
  name: string;
  x: number;
  y: number;
  currentTopic: string | null;
  lastTopicAt: number;
  messagesSinceTopic: number;
  messages: ChatMessage[];
  poll: { question: string; options: [string, string]; votes: Map<string, number> };
}

export function currentFiscalYear(date = new Date()): number {
  const dateParts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "numeric"
  }).formatToParts(date);
  const year = Number(dateParts.find((part) => part.type === "year")?.value);
  const month = Number(dateParts.find((part) => part.type === "month")?.value);
  return month >= 4 ? year : year - 1;
}

export const users = new Map<string, User>();
export const mutes = new Map<string, { until: number; by: string }>();
export const reports: Report[] = [];
export const boardPosts: BoardPost[] = [];
export let roomShutdown = false;
export let alwaysOpen = process.env.ALWAYS_OPEN === "true";

export const tables: TableRecord[] = [
  { id: "table-1", name: "窓ぎわ", x: 35, y: 38, currentTopic: null, lastTopicAt: 0, messagesSinceTopic: 0, messages: [], poll: { question: "エフェクター派？マルチ派？", options: ["単体派", "マルチ派"], votes: new Map() } },
  { id: "table-2", name: "レコード棚", x: 67, y: 35, currentTopic: null, lastTopicAt: 0, messagesSinceTopic: 0, messages: [], poll: { question: "次にコピーするなら？", options: ["新曲", "定番曲"], votes: new Map() } },
  { id: "table-3", name: "ステージ前", x: 47, y: 70, currentTopic: null, lastTopicAt: 0, messagesSinceTopic: 0, messages: [], poll: { question: "練習後のお楽しみは？", options: ["新曲探し", "機材トーク"], votes: new Map() } }
];

export function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function activeBoards(): BoardPost[] {
  const time = Date.now();
  for (let i = boardPosts.length - 1; i >= 0; i--) {
    if (Date.parse(boardPosts[i].expiresAt) <= time) boardPosts.splice(i, 1);
  }
  return [...boardPosts].reverse();
}

export function addReport(report: Omit<Report, "id" | "createdAt"> & { id?: string }): Report {
  const { id, ...details } = report;
  const created: Report = { ...details, id: id || randomUUID(), createdAt: new Date().toISOString() };
  reports.unshift(created);
  return created;
}

export function addBoardPost(post: Omit<BoardPost, "id" | "createdAt" | "expiresAt">): BoardPost {
  const createdAt = new Date();
  const created: BoardPost = {
    ...post,
    id: randomUUID(),
    createdAt: createdAt.toISOString(),
    expiresAt: new Date(createdAt.getTime() + 3 * 24 * 60 * 60 * 1000).toISOString()
  };
  boardPosts.push(created);
  return created;
}

export function setShutdown(value: boolean): void {
  roomShutdown = value;
}

export function setAlwaysOpen(value: boolean): void {
  alwaysOpen = value;
}

export function clearDailyChatState(): void {
  for (const table of tables) {
    table.messages.length = 0;
    table.currentTopic = null;
    table.lastTopicAt = 0;
    table.messagesSinceTopic = 0;
  }
}
