import { timingSafeEqual } from "node:crypto";
import { runRoomPatrol } from "./room-patrol.ts";

interface PatrolRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
}

interface PatrolResponse {
  setHeader(name: string, value: string): void;
  status(code: number): PatrolResponse;
  json(body: unknown): void;
}

interface HandlerDependencies {
  environment: NodeJS.ProcessEnv;
  run: typeof runRoomPatrol;
}

function authorization(request: PatrolRequest): string | undefined {
  const value = Object.entries(request.headers).find(([name]) => name.toLowerCase() === "authorization")?.[1];
  return (Array.isArray(value) ? value[0] : value)?.match(/^Bearer\s+(.+)$/iu)?.[1];
}

function matchesSecret(provided: string | undefined, expected: string | undefined): boolean {
  if (!provided || !expected) return false;
  const providedBytes = Buffer.from(provided, "utf8");
  const expectedBytes = Buffer.from(expected, "utf8");
  return providedBytes.length === expectedBytes.length && timingSafeEqual(providedBytes, expectedBytes);
}

export async function roomPatrolHandler(
  request: PatrolRequest,
  response: PatrolResponse,
  overrides: Partial<HandlerDependencies> = {}
): Promise<void> {
  const dependencies = {
    environment: process.env,
    run: runRoomPatrol,
    ...overrides
  };
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    response.status(405).json({ error: "GETで実行してください。" });
    return;
  }
  if (!dependencies.environment.CRON_SECRET) {
    response.status(503).json({ error: "定期実行の認証設定を確認してください。" });
    return;
  }
  if (!matchesSecret(authorization(request), dependencies.environment.CRON_SECRET)) {
    response.status(401).json({ error: "この操作は許可されていません。" });
    return;
  }
  if (!dependencies.environment.DISCORD_WEBHOOK_URL) {
    response.status(503).json({ error: "Discord Webhookの環境設定を確認してください。" });
    return;
  }

  try {
    response.status(200).json(await dependencies.run());
  } catch (error) {
    console.error("Room patrol request failed", error);
    response.status(503).json({ error: "部室パトロールを実行できませんでした。" });
  }
}

export default roomPatrolHandler;
