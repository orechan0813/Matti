import { randomUUID } from "node:crypto";
import { debugFixture } from "./debug-fixture.ts";
import { isMessageSafe, redactSafetyExcerpt } from "./safety.ts";
import { hash } from "./store.ts";
import {
  findInvitation,
  getSchoolPassphraseHash,
  hashInviteCode,
  joinWithInvitation,
  recordSupabaseSafetyEvent,
  getRoomOverride,
  verifyPassphrase
} from "./supabase.ts";
import { isRoomOpenFor, isWithinRoomHours } from "./room-hours.ts";
import type { User } from "../src/types.ts";

interface JoinRequest {
  method?: string;
  body?: unknown;
}

interface JoinResponse {
  setHeader(name: string, value: string): void;
  status(code: number): JoinResponse;
  json(body: unknown): void;
  end(): void;
}

export interface JoinHandlerDependencies {
  isRoomOpen: (schoolName: string) => Promise<boolean>;
  isProfileSafe: (profile: string) => Promise<boolean>;
  recordFilterDetection: (source: string, message: string) => Promise<void>;
  findInvitation: typeof findInvitation;
  getSchoolPassphraseHash: typeof getSchoolPassphraseHash;
  verifyPassphrase: typeof verifyPassphrase;
  hashInviteCode: typeof hashInviteCode;
  hash: typeof hash;
  joinWithInvitation: typeof joinWithInvitation;
  createToken: () => string;
  onJoined: (user: User) => void;
}

const defaultDependencies: JoinHandlerDependencies = {
  isRoomOpen: (schoolName) => isRoomOpenFor(
    schoolName,
    getRoomOverride,
    () => process.env.ALWAYS_OPEN === "true" || isWithinRoomHours()
  ),
  isProfileSafe: isMessageSafe,
  recordFilterDetection: async (source, message) => {
    const excerpt = redactSafetyExcerpt(message);
    try {
      await recordSupabaseSafetyEvent({ event_type: "filter_block", table_id: source, excerpt });
    } catch (error) {
      console.error("Safety filter event could not be persisted", error);
    }
  },
  findInvitation,
  getSchoolPassphraseHash,
  verifyPassphrase,
  hashInviteCode,
  hash,
  joinWithInvitation,
  createToken: () => randomUUID() + randomUUID(),
  onJoined: () => {}
};

function parseRequestBody(body: unknown): Record<string, unknown> | null {
  let parsed = body;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  return parsed as Record<string, unknown>;
}

export async function joinHandler(
  req: JoinRequest,
  res: JoinResponse,
  overrides: Partial<JoinHandlerDependencies> = {}
): Promise<void> {
  const dependencies = { ...defaultDependencies, ...overrides };
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "POSTで送信してください。" });
    return;
  }
  const body = parseRequestBody(req.body);
  const {
    inviteCode,
    passphrase,
    nickname,
    part,
    avatarColor,
    bandName = "",
    tagline = ""
  } = body || {};

  if (typeof inviteCode !== "string" || typeof passphrase !== "string" || typeof nickname !== "string"
    || typeof part !== "string" || typeof avatarColor !== "string"
    || (tagline !== undefined && typeof tagline !== "string")
    || (bandName !== undefined && typeof bandName !== "string")) {
    res.status(400).json({ error: "入力内容を確認してください。" });
    return;
  }
  const cleanNickname = nickname.trim();
  if (!/^[\p{L}\p{N}_ー-]{1,16}$/u.test(cleanNickname)) {
    res.status(400).json({ error: "ニックネームは1〜16文字で入力してください。" });
    return;
  }
  const cleanBandName = typeof bandName === "string" ? bandName.trim() : "";
  const cleanTagline = typeof tagline === "string" ? tagline.trim() : "";
  const cleanInviteCode = inviteCode.trim();
  const isAllowedInviteLength = cleanInviteCode.length >= 20
    || (cleanInviteCode === debugFixture.inviteCode && process.env.NODE_ENV !== "production");
  if (!isAllowedInviteLength || cleanInviteCode.length > 128
    || passphrase.length < 16 || passphrase.length > 256) {
    res.status(400).json({ error: "招待コードまたは合言葉の形式を確認してください。" });
    return;
  }
  if (cleanBandName.length > 40 || cleanTagline.length > 80) {
    res.status(400).json({ error: "プロフィールの文字数を確認してください。" });
    return;
  }
  if (!["Vo", "Gt", "Ba", "Dr", "Key", "Other"].includes(part)) {
    res.status(400).json({ error: "担当パートを選択してください。" });
    return;
  }
  if (!/^#[0-9a-f]{6}$/iu.test(avatarColor)) {
    res.status(400).json({ error: "アバターの色を選択してください。" });
    return;
  }
  const profile = `${cleanNickname} ${cleanBandName} ${cleanTagline}`;
  let profileSafe: boolean;
  try {
    profileSafe = await dependencies.isProfileSafe(profile);
  } catch (error) {
    console.error("Profile safety check failed", error);
    res.status(503).json({ error: "安全確認を完了できませんでした。時間をおいて再度お試しください。" });
    return;
  }
  if (!profileSafe) {
    await dependencies.recordFilterDetection("入室プロフィール", profile);
    res.status(400).json({ error: "プロフィールに個人情報や使用できない表現は入力できません。" });
    return;
  }
  try {
    const invitation = await dependencies.findInvitation(cleanInviteCode);
    if (!invitation || !invitation.is_active
      || Date.parse(invitation.expires_at) <= Date.now()
      || invitation.used_count >= invitation.max_uses) {
      res.status(403).json({ error: "招待コードが無効か、有効期限が切れています。" });
      return;
    }
    if (!await dependencies.isRoomOpen(invitation.school_name)) {
      res.status(403).json({ error: "お店は閉店中です。" });
      return;
    }
    const expectedPassphraseHash = invitation.school_registration_id
      ? await dependencies.getSchoolPassphraseHash(invitation.school_registration_id)
      : invitation.passphrase_hash;
    if (!expectedPassphraseHash || !dependencies.verifyPassphrase(passphrase, expectedPassphraseHash)) {
      res.status(403).json({ error: "部内合言葉が違うようです。確認してみてください。" });
      return;
    }
    const token = dependencies.createToken();
    const joined = await dependencies.joinWithInvitation({
      codeHash: dependencies.hashInviteCode(cleanInviteCode),
      passphraseHash: expectedPassphraseHash,
      tokenHash: dependencies.hash(token),
      nickname: cleanNickname,
      avatar: avatarColor,
      part,
      favoriteBand: cleanBandName,
      bio: cleanTagline
    });
    if (!joined) {
      res.status(403).json({ error: "招待コードが無効か、利用上限に達しました。" });
      return;
    }
    dependencies.onJoined(joined.user);
    res.json({ token, user: joined.user });
  } catch (error) {
    console.error("Supabase join failed", error);
    res.status(503).json({ error: "入室認証を完了できません。時間をおいて再度お試しください。" });
  }
}

export default joinHandler;