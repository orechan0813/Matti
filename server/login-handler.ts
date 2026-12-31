import { randomUUID } from "node:crypto";
import { hash } from "./store.ts";
import { loginWithPassphrase } from "./supabase.ts";
import type { User } from "../src/types.ts";

interface LoginRequest {
  method?: string;
  body?: unknown;
}

interface LoginResponse {
  setHeader(name: string, value: string): void;
  status(code: number): LoginResponse;
  json(body: unknown): void;
}

export interface LoginHandlerDependencies {
  hash: typeof hash;
  loginWithPassphrase: typeof loginWithPassphrase;
  createToken: () => string;
  onLoggedIn: (user: User) => void;
}

const defaultDependencies: LoginHandlerDependencies = {
  hash,
  loginWithPassphrase,
  createToken: () => randomUUID() + randomUUID(),
  onLoggedIn: () => {}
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

export async function loginHandler(
  req: LoginRequest,
  res: LoginResponse,
  overrides: Partial<LoginHandlerDependencies> = {}
): Promise<void> {
  const dependencies = { ...defaultDependencies, ...overrides };
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "POSTで送信してください。" });
    return;
  }

  const body = parseRequestBody(req.body);
  const { schoolName, nickname, passphrase } = body || {};
  if (typeof schoolName !== "string" || typeof nickname !== "string" || typeof passphrase !== "string") {
    res.status(400).json({ error: "入力内容を確認してください。" });
    return;
  }

  const cleanSchoolName = schoolName.trim();
  const cleanNickname = nickname.trim();
  if (!cleanSchoolName || cleanSchoolName.length > 100
    || !/^[\p{L}\p{N}_ー-]{1,16}$/u.test(cleanNickname)
    || passphrase.length < 16 || passphrase.length > 256) {
    res.status(400).json({ error: "入力内容を確認してください。" });
    return;
  }

  try {
    const token = dependencies.createToken();
    const session = await dependencies.loginWithPassphrase({
      schoolName: cleanSchoolName,
      nickname: cleanNickname,
      passphrase,
      tokenHash: dependencies.hash(token)
    });
    if (!session) {
      res.status(401).json({ error: "ニックネームまたは合言葉が正しくありません。" });
      return;
    }
    dependencies.onLoggedIn(session.user);
    res.json({ token, user: session.user });
  } catch (error) {
    console.error("Login failed", error);
    res.status(503).json({ error: "ログインを完了できませんでした。時間をおいて再度お試しください。" });
  }
}

export default loginHandler;
