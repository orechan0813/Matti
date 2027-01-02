import { createPublicKey, verify } from "node:crypto";
import {
  approveSchoolRegistrationAndNotify,
} from "./school-setup.ts";
import { rejectSupabaseSchoolRegistration } from "./supabase.ts";

const ed25519SpkiPrefix = Buffer.from("302a300506032b6570032100", "hex");
const registrationIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

interface ApiRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  rawBody?: Buffer | string;
  [Symbol.asyncIterator]?: () => AsyncIterator<Uint8Array>;
}

interface ApiResponse {
  status(code: number): this;
  json(body: unknown): this;
}

interface DiscordMessage {
  id?: string;
  channel_id?: string;
  embeds?: Array<Record<string, unknown>>;
}

interface DiscordInteraction {
  id?: string;
  token?: string;
  type?: number;
  application_id?: string;
  channel_id?: string;
  user?: { id?: string };
  member?: { user?: { id?: string } };
  message?: DiscordMessage;
  data?: { custom_id?: string };
}

export interface DiscordInteractionDependencies {
  environment: NodeJS.ProcessEnv;
  approve: (registrationId: string) => Promise<{
    expiresAt: string;
    setupUrl: string;
    emailStatus: "sent" | "failed" | "not_configured";
  } | null>;
  reject: (registrationId: string) => Promise<boolean>;
  send: typeof fetch;
  now: () => number;
}

const defaultDependencies: DiscordInteractionDependencies = {
  environment: process.env,
  approve: (registrationId) => approveSchoolRegistrationAndNotify(registrationId, null),
  reject: (registrationId) => rejectSupabaseSchoolRegistration(registrationId, null),
  send: fetch,
  now: Date.now
};

function firstHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

async function getRawBody(request: ApiRequest): Promise<Buffer | null> {
  if (Buffer.isBuffer(request.rawBody)) return request.rawBody;
  if (typeof request.rawBody === "string") return Buffer.from(request.rawBody);
  if (Buffer.isBuffer(request.body)) return request.body;
  if (typeof request.body === "string") return Buffer.from(request.body);
  if (!request[Symbol.asyncIterator]) return null;

  const chunks: Buffer[] = [];
  let totalSize = 0;
  const stream: AsyncIterable<Uint8Array> = {
    [Symbol.asyncIterator]: () => request[Symbol.asyncIterator]!()
  };
  for await (const chunk of stream) {
    totalSize += chunk.byteLength;
    if (totalSize > 64 * 1024) return null;
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function verifyDiscordSignature(
  body: Buffer,
  signature: string | undefined,
  timestamp: string | undefined,
  publicKeyHex: string | undefined,
  now: number
): boolean {
  if (!signature || !/^[0-9a-f]{128}$/iu.test(signature)
    || !timestamp || !/^\d{10,}$/u.test(timestamp)
    || !publicKeyHex || !/^[0-9a-f]{64}$/iu.test(publicKeyHex)) return false;
  const signedAt = Number(timestamp) * 1000;
  if (!Number.isSafeInteger(signedAt) || Math.abs(now - signedAt) > 5 * 60 * 1000) return false;
  try {
    const key = createPublicKey({
      key: Buffer.concat([ed25519SpkiPrefix, Buffer.from(publicKeyHex, "hex")]),
      format: "der",
      type: "spki"
    });
    return verify(null, Buffer.concat([Buffer.from(timestamp), body]), key, Buffer.from(signature, "hex"));
  } catch {
    return false;
  }
}

function interactionResponse(response: ApiResponse, status: number, body: unknown): void {
  response.status(status).json(body);
}

function ephemeralMessage(content: string) {
  return { type: 4, data: { content, flags: 64 } };
}

async function editOriginalMessage(
  interaction: DiscordInteraction,
  environment: NodeJS.ProcessEnv,
  send: typeof fetch,
  title: string
): Promise<void> {
  const token = environment.DISCORD_BOT_TOKEN;
  const channelId = interaction.channel_id;
  const message = interaction.message;
  if (!token || !channelId || !message?.id) throw new Error("Discord message edit configuration is incomplete.");
  const originalEmbed = message.embeds?.[0] || {};
  const color = title.includes("承認済み") ? 0x62a878 : title.includes("却下済み") ? 0xb84c43 : 0xc2945a;
  const response = await send(`https://discord.com/api/v10/channels/${channelId}/messages/${message.id}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bot ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      allowed_mentions: { parse: [] },
      embeds: [{ ...originalEmbed, title, color }],
      components: []
    }),
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) throw new Error(`Discord message update failed with status ${response.status}.`);
}

export async function discordInteractionsHandler(
  request: ApiRequest,
  response: ApiResponse,
  dependencies: DiscordInteractionDependencies = defaultDependencies
): Promise<void> {
  if (request.method !== "POST") {
    interactionResponse(response, 405, { error: "POSTで送信してください。" });
    return;
  }
  const body = await getRawBody(request);
  if (!body || body.length > 64 * 1024) {
    interactionResponse(response, 400, { error: "Invalid request body." });
    return;
  }
  const validSignature = verifyDiscordSignature(
    body,
    firstHeader(request.headers["x-signature-ed25519"]),
    firstHeader(request.headers["x-signature-timestamp"]),
    dependencies.environment.DISCORD_PUBLIC_KEY,
    dependencies.now()
  );
  if (!validSignature) {
    interactionResponse(response, 401, { error: "Invalid Discord signature." });
    return;
  }

  let interaction: DiscordInteraction;
  try {
    interaction = JSON.parse(body.toString("utf8")) as DiscordInteraction;
  } catch {
    interactionResponse(response, 400, { error: "Invalid Discord interaction." });
    return;
  }
  if (interaction.type === 1) {
    interactionResponse(response, 200, { type: 1 });
    return;
  }
  if (interaction.type !== 3) {
    interactionResponse(response, 400, ephemeralMessage("この操作には対応していません。"));
    return;
  }

  const environment = dependencies.environment;
  const userId = interaction.user?.id || interaction.member?.user?.id;
  const adminUserId = environment.DISCORD_ADMIN_USER_ID;
  if (!adminUserId || userId !== adminUserId) {
    interactionResponse(response, 200, ephemeralMessage("承認権限がありません。"));
    return;
  }
  if (!environment.DISCORD_BOT_TOKEN || !environment.DISCORD_CHANNEL_ID
    || interaction.channel_id !== environment.DISCORD_CHANNEL_ID
    || !interaction.message?.id
    || !interaction.id || !interaction.token) {
    interactionResponse(response, 200, ephemeralMessage("申請通知の設定を確認してください。"));
    return;
  }
  const customId = interaction.data?.custom_id || "";
  const match = /^school-(approve|reject):(.+)$/u.exec(customId);
  if (!match || !registrationIdPattern.test(match[2])) {
    interactionResponse(response, 200, ephemeralMessage("申請IDを確認できません。"));
    return;
  }
  if (!interaction.application_id) {
    interactionResponse(response, 200, ephemeralMessage("Discordアプリの設定を確認してください。"));
    return;
  }

  try {
    const callback = await dependencies.send(
      `https://discord.com/api/v10/interactions/${interaction.id}/${interaction.token}/callback`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: 6 }),
        signal: AbortSignal.timeout(2_500)
      }
    );
    if (!callback.ok) throw new Error(`Discord interaction defer failed with status ${callback.status}.`);
  } catch (error) {
    console.error("Discord school approval acknowledgement failed", error);
    interactionResponse(response, 503, { error: "Discordの操作を受け付けられませんでした。" });
    return;
  }

  try {
    if (match[1] === "reject") {
      const rejected = await dependencies.reject(match[2]);
      await editOriginalMessageSafely(
        interaction,
        environment,
        dependencies.send,
        rejected ? "学校登録申請 - 却下済み" : "学校登録申請 - 対応済み"
      );
      await sendEphemeralFollowupSafely(
        interaction,
        dependencies.send,
        rejected ? "申請を却下しました。" : "申請は未対応ではないか、すでに処理されています。"
      );
    } else {
      const approved = await dependencies.approve(match[2]);
      await editOriginalMessageSafely(
        interaction,
        environment,
        dependencies.send,
        approved ? "学校登録申請 - 承認済み" : "学校登録申請 - 対応済み"
      );
      if (approved) {
        const mailStatus = approved.emailStatus === "sent"
          ? "登録先メールアドレスへ設定URLを送信しました。"
          : approved.emailStatus === "failed"
            ? "メール送信に失敗しました。次のURLを管理者へ手動で送ってください。"
            : "メール設定がないため、次のURLを管理者へ手動で送ってください。";
        await sendEphemeralFollowupSafely(
          interaction,
          dependencies.send,
          `申請を承認しました。${mailStatus}\n${approved.setupUrl}`
        );
      } else {
        await sendEphemeralFollowupSafely(interaction, dependencies.send, "申請は未対応ではないか、すでに処理されています。");
      }
    }
  } catch (error) {
    console.error("Discord school registration approval failed", error);
    await sendEphemeralFollowupSafely(interaction, dependencies.send, "申請を処理できませんでした。設定を確認してから再試行してください。");
  }
  interactionResponse(response, 200, { ok: true });
}

async function sendEphemeralFollowup(
  interaction: DiscordInteraction,
  send: typeof fetch,
  content: string
): Promise<void> {
  if (!interaction.application_id || !interaction.token) throw new Error("Discord interaction follow-up configuration is incomplete.");
  const response = await send(`https://discord.com/api/v10/webhooks/${interaction.application_id}/${interaction.token}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content, flags: 64, allowed_mentions: { parse: [] } }),
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) throw new Error(`Discord interaction follow-up failed with status ${response.status}.`);
}

async function sendEphemeralFollowupSafely(
  interaction: DiscordInteraction,
  send: typeof fetch,
  content: string
): Promise<void> {
  try {
    await sendEphemeralFollowup(interaction, send, content);
  } catch (error) {
    console.error("Discord school registration result could not be sent", error);
  }
}

async function editOriginalMessageSafely(
  interaction: DiscordInteraction,
  environment: NodeJS.ProcessEnv,
  send: typeof fetch,
  title: string
): Promise<void> {
  try {
    await editOriginalMessage(interaction, environment, send, title);
  } catch (error) {
    console.error("Discord school registration message could not be updated", error);
  }
}

export const config = { api: { bodyParser: false } };
export default discordInteractionsHandler;
