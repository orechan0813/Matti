import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent, type PointerEvent } from "react";
import { io, type Socket } from "socket.io-client";
import type { BoardPost, CafeTable, ChatMessage, PlayerAvatar, Report, RoomState, User } from "./types";
import { getAvatarIdForProfile, type AvatarDirection, type AvatarGender } from "./avatar";
import {
  canvasToRoom,
  getTableExitPosition,
  getTableSeatPosition,
  isNearTableSeat,
  moveRoomPosition
} from "./room-geometry";
import { drawCafeRoom, isBoardHit } from "./room-art";
import { loadRoomAssets, type RoomAssets } from "./room-assets";
import { getTableTopicSummary } from "./room-topic";

type Screen = "cafe" | "board" | "cards" | "admin" | "advisor";
type Position = { x: number; y: number };
type Direction = { x: number; y: number };

function getJoystickDirection(event: PointerEvent<HTMLButtonElement>): Direction {
  const rect = event.currentTarget.getBoundingClientRect();
  const radius = Math.max(1, Math.min(rect.width, rect.height) / 2 - 16);
  const x = (event.clientX - (rect.left + rect.width / 2)) / radius;
  const y = (event.clientY - (rect.top + rect.height / 2)) / radius;
  const magnitude = Math.hypot(x, y);
  const scale = magnitude > 1 ? 1 / magnitude : 1;
  return { x: x * scale, y: y * scale };
}

interface AdvisorInvite {
  id: string;
  label: string;
  school_name: string;
  role: "member" | "sub_mod" | "admin";
  max_uses: number;
  used_count: number;
  expires_at: string;
  is_active: boolean;
  created_at: string;
}

interface AdvisorSchoolRegistration {
  id: string;
  source: "school" | "tutti";
  school_name: string;
  club_name: string;
  applicant_name: string;
  applicant_role: string;
  applicant_email: string;
  advisor_email: string;
  tutti_admin_email: string | null;
  activity_memo: string;
  status: "pending" | "approved" | "rejected";
  notification_status: "not_sent" | "pending" | "sent" | "failed";
  submitted_at: string;
  decided_at: string | null;
  invite_code_id: string | null;
}

interface AdvisorSafetyEvent {
  id: string;
  event_type: "filter_block" | "ai_warning";
  table_id: string;
  excerpt: string;
  created_at: string;
}

const colors = ["#f3a55a", "#e98691", "#83b8e3", "#9ac87d", "#bf9be8", "#f0d26c"];

function apiPath(path: string): string {
  if (!import.meta.env.PROD) return path;
  const parsed = new URL(path, window.location.origin);
  const routeByPath: Record<string, string> = {
    "/api/chat": "chat",
    "/api/board": "board",
    "/api/presence": "presence",
    "/api/vote": "vote",
    "/api/profile": "profile",
    "/api/reports": "reports",
    "/api/mute": "mute",
    "/api/moderation/mute": "mute"
  };
  const route = routeByPath[parsed.pathname];
  if (!route) return path;
  parsed.searchParams.set("route", route);
  return `/api/community?${parsed.searchParams.toString()}`;
}

function defaultInviteExpiry(): string {
  const date = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

async function request<T>(path: string, token: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(apiPath(path), {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers
    }
  });
  const result = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new ApiRequestError(result.error || "通信に失敗しました。", response.status);
  return result;
}

class ApiRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function useRoom(token: string | null, setUser: (user: User | null) => void) {
  const [room, setRoom] = useState<RoomState | null>(null);
  const [messages, setMessages] = useState<Record<string, ChatMessage[]>>({});
  const [players, setPlayers] = useState<Record<string, PlayerAvatar>>({});
  const socketRef = useRef<Socket | null>(null);

  const refresh = useCallback(async () => {
    if (!token) return;
    try {
      const state = await request<RoomState>("/api/state", token);
      setRoom(state);
      setUser(state.currentUser);
      if (!state.open) window.dispatchEvent(new Event("matti:room-closed"));
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 401) {
        localStorage.removeItem("matti-session");
        localStorage.removeItem("matti-user");
        setRoom(null);
        setUser(null);
      } else {
        console.error("Room state refresh failed", error);
      }
    }
  }, [token, setUser]);
  const appendMessage = useCallback((message: ChatMessage | null, removeId?: string) => {
    if (removeId) {
      setMessages((current) => Object.fromEntries(Object.entries(current).map(([tableId, items]) => [
        tableId,
        items.filter((item) => item.id !== removeId)
      ])));
    }
    if (message) {
      setMessages((current) => ({
        ...current,
        [message.tableId]: [...(current[message.tableId] || []).filter((item) => item.id !== message.id).slice(-49), message]
      }));
    }
  }, []);
  const replaceHistory = useCallback((tableId: string, history: ChatMessage[]) => {
    setMessages((current) => ({
      ...current,
      [tableId]: [
        ...(current[tableId] || []).filter((message) => message.id.startsWith("pending-")),
        ...history
      ]
    }));
  }, []);

  useEffect(() => {
    if (!token) {
      setRoom(null);
      setMessages({});
      setPlayers({});
      return;
    }
    let active = true;
    let pollingTimer: number | undefined;
    let statePollingTimer: number | undefined;
    const stopCommunityPolling = () => {
      if (pollingTimer !== undefined) window.clearInterval(pollingTimer);
      pollingTimer = undefined;
    };
    const stopPolling = () => {
      stopCommunityPolling();
      if (statePollingTimer !== undefined) window.clearInterval(statePollingTimer);
      statePollingTimer = undefined;
    };
    const pollCommunity = async () => {
      try {
        const presence = await request<{ players: PlayerAvatar[] }>("/api/presence", token);
        if (!active) return;
        setPlayers(Object.fromEntries(presence.players.map((avatar) => [avatar.id, avatar])));
        setRoom((current) => current && ({ ...current, usersOnline: presence.players.length }));
      } catch (error) {
        if (!(error instanceof ApiRequestError && error.status === 401)) {
          console.error("Community polling failed", error);
        }
      }
    };
    const startPolling = () => {
      if (!active || pollingTimer !== undefined) return;
      void refresh();
      void pollCommunity();
      pollingTimer = window.setInterval(() => void pollCommunity(), 2500);
    };
    const socket = io({ auth: { token }, reconnection: false });
    socketRef.current = socket;
    void refresh();
    statePollingTimer = window.setInterval(() => void refresh(), 15_000);
    socket.on("connect", () => {
      if (import.meta.env.PROD) startPolling();
      else stopCommunityPolling();
    });
    socket.on("connect_error", startPolling);
    socket.on("disconnect", startPolling);
    socket.on("room:state", (state: RoomState) => {
      if (active) {
        setRoom(state);
        setUser(state.currentUser);
        if (!state.open) window.dispatchEvent(new Event("matti:room-closed"));
      }
    });
    socket.on("chat:reset", () => {
      if (active) {
        setMessages({});
        window.dispatchEvent(new Event("matti:daily-reset"));
      }
    });
    socket.on("room:topic", ({ tableId, currentTopic }: { tableId: string; currentTopic: string }) => {
      if (active) setRoom((current) => current && ({
        ...current,
        tables: current.tables.map((table) => table.id === tableId ? { ...table, currentTopic } : table)
      }));
    });
    socket.on("chat:message", (message: ChatMessage) => {
      if (active) setMessages((current) => ({
        ...current,
        [message.tableId]: [...(current[message.tableId] || []).slice(-49), message]
      }));
    });
    socket.on("players:state", (avatars: PlayerAvatar[]) => {
      if (active) setPlayers(Object.fromEntries(avatars.map((avatar) => [avatar.id, avatar])));
    });
    socket.on("player:joined", (avatar: PlayerAvatar) => {
      if (active) setPlayers((current) => ({ ...current, [avatar.id]: avatar }));
    });
    socket.on("player:moved", (avatar: Pick<PlayerAvatar, "id" | "x" | "y" | "direction">) => {
      if (active) setPlayers((current) => current[avatar.id]
        ? { ...current, [avatar.id]: { ...current[avatar.id], ...avatar, movingUntil: Date.now() + 260 } }
        : current);
    });
    socket.on("player:sit", ({ id, tableId }: { id: string; tableId: string | null }) => {
      if (active) setPlayers((current) => current[id]
        ? { ...current, [id]: { ...current[id], sittingTableId: tableId } }
        : current);
    });
    socket.on("player:left", ({ id }: { id: string }) => {
      if (active) setPlayers((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
    });
    socket.on("table:history", (history: ChatMessage[]) => {
      if (active && history.length) setMessages((current) => ({ ...current, [history[0].tableId]: history }));
    });
    socket.on("moderation:reports", (newReports: Report[]) => {
      if (active) setRoom((current) => current && ({ ...current, reports: newReports }));
    });
    socket.on("presence", ({ count }: { count: number }) => {
      if (active) setRoom((current) => current && ({ ...current, usersOnline: count }));
    });
    socket.on("room:closed", ({ closed }: { closed: boolean }) => {
      if (active) setRoom((current) => current && ({
        ...current,
        open: closed ? false : current.alwaysOpen,
        closedByAdmin: closed
      }));
      if (closed) window.dispatchEvent(new Event("matti:room-closed"));
    });
    socket.on("moderation:muted", () => window.dispatchEvent(new CustomEvent("matti:notice", { detail: "少しだけ発言をお休み中です。" })));
    socket.on("moderation:unmuted", () => window.dispatchEvent(new CustomEvent("matti:notice", { detail: "発言できるようになりました。" })));
    socket.on("chat:error", ({ message }: { message: string }) => window.dispatchEvent(new CustomEvent("matti:notice", { detail: message })));
    socket.on("table:full", ({ message }: { message: string }) => window.dispatchEvent(new CustomEvent("matti:notice", { detail: message })));
    if (import.meta.env.PROD) startPolling();
    return () => {
      active = false;
      stopPolling();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [token, refresh]);

  return { room, setRoom, messages, players, socket: socketRef, appendMessage, replaceHistory };
}

function JoinScreen({ onJoin }: {
  onJoin: (token: string, user: User) => void;
}) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [inviteCode, setInviteCode] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [schoolName, setSchoolName] = useState("");
  const [nickname, setNickname] = useState("");
  const [part, setPart] = useState("Gt");
  const [gender, setGender] = useState<AvatarGender | "">("");
  const [bandName, setBandName] = useState("");
  const [tagline, setTagline] = useState("");
  const [avatarColor, setAvatarColor] = useState(colors[0]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showSchoolRegistration, setShowSchoolRegistration] = useState(false);
  const [showTuttiRegistration, setShowTuttiRegistration] = useState(false);
  const avatarId = gender ? getAvatarIdForProfile(part, gender) : null;

  async function submitRegistration(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inviteCode,
          passphrase,
          nickname,
          part,
          bandName,
          tagline,
          avatarColor,
          avatarId
        })
      });
      const result = await response.json() as { token?: string; user?: User; error?: string };
      if (!response.ok || !result.token || !result.user) throw new Error(result.error || "入室できませんでした。");
      onJoin(result.token, result.user);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "入室できませんでした。");
    } finally {
      setBusy(false);
    }
  }

  async function submitLogin(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ schoolName, nickname, passphrase })
      });
      const result = await response.json() as { token?: string; user?: User; error?: string };
      if (!response.ok || !result.token || !result.user) {
        throw new Error(result.error || "ニックネームまたは合言葉が正しくありません。");
      }
      onJoin(result.token, result.user);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "ログインできませんでした。");
    } finally {
      setBusy(false);
    }
  }

  return <main className={`join-page ${busy ? "is-entering" : ""}`}>
    <div className="tavern-wall" aria-hidden="true">
      <div className="tavern-sign"><span>MATTI</span><small>放課後の音楽酒場</small></div>
      <div className="wall-sconce sconce-left"><i /><b /></div>
      <div className="wall-sconce sconce-right"><i /><b /></div>
      <svg className="tavern-guitar" viewBox="0 0 100 250" shapeRendering="crispEdges">
        <path d="M47 16h10v113h-10z" fill="#d2a35e" />
        <path d="M44 21h16v6H44zm0 13h16v4H44zm0 13h16v4H44zm0 13h16v4H44zm0 13h16v4H44zm0 13h16v4H44zm-5-69h5v7h-5zm21 0h5v7h-5z" fill="#eed79b" />
        <path d="M41 121h22v12H41zm-10 13h42v22H31zm-9 22h60v24H22zm9 24h42v16H31z" fill="#b85d45" />
        <path d="M45 145h14v19H45zm4-20h6v56h-6z" fill="#53382c" />
        <path d="M12 214h76v8H12zm8 8h60v8H20z" fill="#bd9860" />
      </svg>
      <div className="amp-stack"><span>AMP</span><i /><b /><small>♪</small></div>
      <div className="drum-kit"><i /><b /><em /><span /></div>
      <div className="wall-picks">◆<br />♫<br />◆</div>
      <div className="tavern-floor" />
    </div>
    <section className="join-card pixel-frame" aria-labelledby="join-title">
      <div className="join-card-header">
        <div className="brand-mark" aria-hidden="true">M</div>
        <p className="eyebrow">AFTER-SCHOOL MUSIC TAVERN</p>
        <h1 id="join-title">扉の向こうは、放課後。</h1>
        <p className="muted">仲間の音が待つ、軽音部のオンライン酒場。</p>
        <div className="window-caption"><span className="cursor-blink">▶</span> {mode === "login" ? "登録済みの部員はこちら" : "招待された部員の新規登録"}</div>
      </div>
      {mode === "login" ? <form onSubmit={submitLogin}>
        <label>学校名<input required maxLength={100} value={schoolName} onChange={(e) => setSchoolName(e.target.value)} autoComplete="organization" placeholder="登録した学校名" /></label>
        <label>ニックネーム<input required maxLength={16} value={nickname} onChange={(e) => setNickname(e.target.value)} autoComplete="nickname" placeholder="登録した表示名" /></label>
        <label>組織の合言葉<input required type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="current-password" placeholder="部内合言葉" /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary-button full-width join-button" disabled={busy}>
          {busy ? <><span className="door-spinner" aria-hidden="true" />照合しています…</> : <><span className="cursor-blink" aria-hidden="true">▶</span> 部室に再入室</>}
        </button>
        <button className="text-button auth-switch" type="button" onClick={() => { setError(""); setMode("register"); }}>はじめての方はこちら（新規登録）</button>
      </form> : <form onSubmit={submitRegistration}>
        <label>招待コード<input required value={inviteCode} onChange={(e) => setInviteCode(e.target.value)} autoComplete="off" placeholder="招待コードを入力" /></label>
        <label>部内合言葉<input required type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="current-password" placeholder="合言葉を入力" /></label>
        <div className="form-grid">
          <label>ニックネーム<input required maxLength={16} value={nickname} onChange={(e) => setNickname(e.target.value)} autoComplete="nickname" placeholder="表示名" /></label>
          <label>担当パート<select value={part} onChange={(e) => setPart(e.target.value)}>
            <option value="Vo">Vo</option><option value="Gt">Gt</option><option value="Ba">Ba</option><option value="Dr">Dr</option><option value="Key">Key</option><option value="Other">その他</option>
          </select></label>
        </div>
        <div className="avatar-setting-row">
          <label>性別（アバター設定用）
            <select required value={gender} onChange={(event) => {
              const value = event.currentTarget.value;
              if (value === "male" || value === "female" || value === "") setGender(value);
            }}>
              <option value="">選択してください</option>
              <option value="male">男性</option>
              <option value="female">女性</option>
            </select>
          </label>
          <div className="avatar-auto-preview" aria-live="polite">
            {avatarId && <span className="avatar-sheet-preview" style={{ backgroundImage: `url("/assets/avatar_${avatarId}.png")` }} />}
            <small>{avatarId ? `${gender === "male" ? "男子" : "女子"}・${part === "Gt" || part === "Ba" ? "ギターあり" : "手ぶら"}` : "性別を選ぶとアバターが決まります"}</small>
          </div>
        </div>
        <small className="avatar-privacy-note">性別は送信・保存せず、割り当てたアバターだけを保存します。</small>
        <label>バンド名 <span className="optional">（名刺用・任意）</span><input maxLength={40} value={bandName} onChange={(e) => setBandName(e.target.value)} placeholder="例：放課後セッションズ" /></label>
        <label>名刺のひとこと <span className="optional">（任意）</span><input maxLength={80} value={tagline} onChange={(e) => setTagline(e.target.value)} placeholder="コピー曲・好きな音楽など" /></label>
        <div className="color-row"><span>アバターカラー</span>{colors.map((color) => <button key={color} type="button" aria-label={`色 ${color}`} aria-pressed={avatarColor === color} className={`color-dot ${avatarColor === color ? "chosen" : ""}`} style={{ backgroundColor: color }} onClick={() => setAvatarColor(color)} />)}</div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary-button full-width join-button" disabled={busy || !avatarId}>
          {busy ? <><span className="door-spinner" aria-hidden="true" />扉を開いています…</> : <><span className="cursor-blink" aria-hidden="true">▶</span> 部室に入る</>}
        </button>
        <button className="text-button auth-switch" type="button" onClick={() => { setError(""); setMode("login"); }}>すでに登録済みの方はこちら（ログイン）</button>
      </form>}
      {mode === "register" && <div className="school-application">
        <button type="button" onClick={() => setShowSchoolRegistration(true)}>新規学校登録申請を開く</button>
      </div>}
      <div className="school-application">
        <button type="button" onClick={() => setShowTuttiRegistration(true)}>🎵 Tuttiを利用して登録申請する</button>
      </div>
      <p className="fine-print">本名やSNSアカウントなど、個人情報は入力しないでください。</p>
    </section>
    {showSchoolRegistration && <SchoolRegistrationDialog onClose={() => setShowSchoolRegistration(false)} />}
    {showTuttiRegistration && <TuttiRegistrationDialog onClose={() => setShowTuttiRegistration(false)} />}
  </main>;
}

function SchoolRegistrationDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [schoolName, setSchoolName] = useState("");
  const [clubName, setClubName] = useState("");
  const [applicantName, setApplicantName] = useState("");
  const [applicantRole, setApplicantRole] = useState("");
  const [email, setEmail] = useState("");
  const [advisorEmail, setAdvisorEmail] = useState("");
  const [activityMemo, setActivityMemo] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/school-registration", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ schoolName, clubName, applicantName, applicantRole, email, advisorEmail, activityMemo })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "申請を送信できませんでした。");
      setSubmitted(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "申請を送信できませんでした。");
    } finally {
      setBusy(false);
    }
  }
  return <dialog
    ref={dialogRef}
    className="school-registration-dialog"
    aria-labelledby="school-registration-title"
    onCancel={(event) => {
      event.preventDefault();
      onClose();
    }}
  >
    <div className="application-window">
      <header className="application-header">
        <div>
          <span className="section-label">GUILD REGISTRATION DESK</span>
          <h2 id="school-registration-title">新しい学校の登録申請</h2>
        </div>
        <button className="application-close" type="button" onClick={onClose} aria-label="申請フォームを閉じる">×</button>
      </header>
      {submitted ? <div className="application-success" role="status">
        <span className="success-icon" aria-hidden="true">✓</span>
        <h3>申請を運営へ届けました</h3>
        <p>確認後、登録についてご連絡します。ありがとうございました。</p>
        <button className="primary-button application-submit" type="button" onClick={onClose}>酒場へ戻る</button>
      </div> : <>
        <p className="application-intro">学校と部活動の情報を入力してください。連絡先は運営用Discordへ通知され、承認時には申請者・顧問の両方へ招待情報をメールします。</p>
        <form className="application-form" onSubmit={submit}>
          <label>学校名<input required maxLength={100} value={schoolName} onChange={(event) => setSchoolName(event.target.value)} placeholder="例：〇〇高等学校" /></label>
          <label>部活名<input required maxLength={80} value={clubName} onChange={(event) => setClubName(event.target.value)} placeholder="例：軽音楽部" /></label>
          <div className="application-form-grid">
            <label>申請者名<input required maxLength={80} value={applicantName} onChange={(event) => setApplicantName(event.target.value)} autoComplete="name" /></label>
            <label>役職<input required maxLength={40} value={applicantRole} onChange={(event) => setApplicantRole(event.target.value)} placeholder="顧問・副顧問など" /></label>
          </div>
          <label>連絡用メールアドレス<input required type="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" placeholder="teacher@example.jp" /></label>
          <label>顧問のメールアドレス<input required type="email" maxLength={254} value={advisorEmail} onChange={(event) => setAdvisorEmail(event.target.value)} autoComplete="email" placeholder="advisor@example.jp" /></label>
          <label>活動状況・補足メモ <span className="optional">（任意・1000文字まで）</span>
            <textarea maxLength={1000} value={activityMemo} onChange={(event) => setActivityMemo(event.target.value)} rows={4} placeholder="活動人数や登録したい理由など" />
          </label>
          <label className="application-consent">
            <input required type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
            <span>申請内容と連絡先が運営用Discordへ送信され、承認時には両方のメールアドレスへ招待情報が送信されることを確認しました。</span>
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary-button application-submit" disabled={busy}>
            {busy ? "運営へ送信中…" : <><span className="cursor-blink" aria-hidden="true">▶</span> 申請を送信する</>}
          </button>
        </form>
        <p className="application-footnote">申請受付にはサーバー側のDiscord Webhook設定が必要です。個人のSNS IDは記入しないでください。</p>
      </>}
    </div>
  </dialog>;
}

function TuttiRegistrationDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [schoolName, setSchoolName] = useState("");
  const [clubName, setClubName] = useState("");
  const [tuttiAdminEmail, setTuttiAdminEmail] = useState("");
  const [activityMemo, setActivityMemo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/school-registration", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: "tutti", schoolName, clubName, tuttiAdminEmail, activityMemo })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "申請を送信できませんでした。");
      setSubmitted(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "申請を送信できませんでした。");
    } finally {
      setBusy(false);
    }
  }

  return <dialog
    ref={dialogRef}
    className="school-registration-dialog"
    aria-labelledby="tutti-registration-title"
    onCancel={(event) => {
      event.preventDefault();
      onClose();
    }}
  >
    <div className="application-window">
      <header className="application-header">
        <div>
          <span className="section-label">TUTTI REGISTRATION</span>
          <h2 id="tutti-registration-title">Tuttiを利用して登録申請</h2>
        </div>
        <button className="application-close" type="button" onClick={onClose} aria-label="申請フォームを閉じる">×</button>
      </header>
      {submitted ? <div className="application-success" role="status">
        <span className="success-icon" aria-hidden="true">✓</span>
        <h3>申請を運営へ届けました</h3>
        <p>運営がDiscordとSupabaseで確認し、承認後にTutti管理者メールへ合言葉設定URLを送信します。</p>
        <button className="primary-button application-submit" type="button" onClick={onClose}>閉じる</button>
      </div> : <>
        <p className="application-intro">学校と部活名、Tutti管理者として登録済みのメールアドレスを入力してください。</p>
        <form className="application-form" onSubmit={submit}>
          <label>学校名<input required maxLength={100} value={schoolName} onChange={(event) => setSchoolName(event.target.value)} autoComplete="organization" /></label>
          <label>部活名<input required maxLength={80} value={clubName} onChange={(event) => setClubName(event.target.value)} /></label>
          <label>Tutti管理者登録メールアドレス<input required type="email" maxLength={254} value={tuttiAdminEmail} onChange={(event) => setTuttiAdminEmail(event.target.value)} autoComplete="email" /></label>
          <label>備考 <span className="optional">（任意・1000文字まで）</span>
            <textarea maxLength={1000} value={activityMemo} onChange={(event) => setActivityMemo(event.target.value)} rows={3} />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary-button application-submit" disabled={busy}>
            {busy ? "運営へ送信中…" : "登録申請を送信する"}
          </button>
        </form>
      </>}
    </div>
  </dialog>;
}

function CafeCanvas({ position, tables, boards, user, players, sittingTableId, moving, facing, onTableClick, onViewBoard }: {
  position: Position;
  tables: CafeTable[];
  boards: BoardPost[];
  user: User;
  players: PlayerAvatar[];
  sittingTableId: string | null;
  moving: boolean;
  facing: AvatarDirection;
  onTableClick: (table: CafeTable) => void;
  onViewBoard: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [assets, setAssets] = useState<RoomAssets | null>(null);
  const [assetError, setAssetError] = useState("");
  const [animationFrame, setAnimationFrame] = useState(0);
  const remoteMoving = players.some((player) => player.movingUntil > Date.now());

  useEffect(() => {
    let active = true;
    void loadRoomAssets().then((loadedAssets) => {
      if (active) setAssets(loadedAssets);
    }).catch((error: unknown) => {
      console.error("Could not load map artwork", error);
      if (active) setAssetError("マップ画像を読み込めませんでした。再読み込みしてください。");
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!moving && !remoteMoving) return;
    const timer = window.setInterval(() => setAnimationFrame((frame) => frame + 1), 180);
    return () => window.clearInterval(timer);
  }, [moving, remoteMoving]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || !assets) return;
    drawCafeRoom(context, tables, boards, user, position, players, sittingTableId, assets, moving, facing, animationFrame);
  }, [position, tables, boards, user, players, sittingTableId, assets, moving, facing, animationFrame]);

  function clickMap(event: MouseEvent<HTMLCanvasElement>) {
    const canvas = event.currentTarget;
    const rect = event.currentTarget.getBoundingClientRect();
    const localPoint = {
      x: (event.clientX - rect.left) * canvas.width / rect.width,
      y: (event.clientY - rect.top) * canvas.height / rect.height
    };
    const boardPoint = localPoint;
    if (isBoardHit(boardPoint) && Math.hypot((position.x - 83) * 1.1, position.y - 14) < 12) {
      onViewBoard();
      return;
    }
    const { x, y } = canvasToRoom(localPoint, canvas.width, canvas.height);
    const nearby = tables.find((table) => Math.hypot((table.x - x) * 1.1, table.y - y) < 10);
    if (nearby && Math.hypot((nearby.x - position.x) * 1.1, nearby.y - position.y) < 16) onTableClick(nearby);
  }

  return <>
    <canvas ref={canvasRef} className="cafe-canvas" width={1000} height={620} onClick={clickMap} aria-label="暖色の音楽酒場、千葉の間。テーブルや掲示板を選んで交流できます。" />
    {!assets && <p className="map-asset-status" role={assetError ? "alert" : "status"}>{assetError || "マップ画像を読み込んでいます…"}</p>}
  </>;
}

function ChatPanel({ table, messages, user, token, socket, onClose, onMessageSent, onHistoryLoaded, onTopicUpdated, refresh }: {
  table: CafeTable; messages: ChatMessage[]; user: User; token: string; socket: Socket | null;
  onClose: () => void;
  onMessageSent: (message: ChatMessage | null, temporaryId?: string) => void;
  onHistoryLoaded: (tableId: string, history: ChatMessage[]) => void;
  onTopicUpdated: (tableId: string, topic: string) => void; refresh: () => void;
}) {
  const [text, setText] = useState("");
  const [notice, setNotice] = useState("");
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sitAfterJoining = () => socket?.emit("table:sit", table.id, true);
    socket?.once("table:history", sitAfterJoining);
    socket?.emit("table:join", table.id);
    return () => {
      socket?.off("table:history", sitAfterJoining);
      socket?.emit("table:leave");
    };
  }, [table.id, socket]);

  useEffect(() => {
    if (!import.meta.env.PROD) return;
    let active = true;
    const loadHistory = () => {
      void request<{ messages: ChatMessage[]; currentTopic?: string | null }>(`/api/chat?tableId=${encodeURIComponent(table.id)}`, token)
        .then((result) => {
          if (!active) return;
          onHistoryLoaded(table.id, result.messages);
          if (result.currentTopic) onTopicUpdated(table.id, result.currentTopic);
        })
        .catch((error: unknown) => {
          if (active && !(error instanceof ApiRequestError && error.status === 403)) {
            console.error("Chat history polling failed", error);
          }
        });
    };
    loadHistory();
    const timer = window.setInterval(loadHistory, 2500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [table.id, token, onHistoryLoaded, onTopicUpdated]);

  useEffect(() => {
    const element = listRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages.length]);

  useEffect(() => {
    const show = (event: Event) => setNotice((event as CustomEvent<string>).detail);
    window.addEventListener("matti:notice", show);
    return () => window.removeEventListener("matti:notice", show);
  }, []);

  async function vote(choice: number) {
    try {
      await request("/api/vote", token, { method: "POST", body: JSON.stringify({ tableId: table.id, choice }) });
      refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "投票できませんでした。");
    }
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    const body = text.trim();
    if (!body) return;
    setText("");
    if (!import.meta.env.PROD && socket?.connected) {
      socket.emit("chat:send", { tableId: table.id, body });
      return;
    }
    const temporaryId = `pending-${crypto.randomUUID()}`;
    onMessageSent({
      id: temporaryId,
      tableId: table.id,
      user: { id: user.id, nickname: user.nickname, avatarColor: user.avatarColor, part: user.part },
      body,
      createdAt: new Date().toISOString()
    });
    try {
      const result = await request<{ message: ChatMessage }>("/api/chat", token, {
        method: "POST",
        body: JSON.stringify({ tableId: table.id, body })
      });
      onMessageSent(result.message, temporaryId);
    } catch (error) {
      onMessageSent(null, temporaryId);
      setNotice(error instanceof Error ? error.message : "送信できませんでした。");
    }
  }

  async function report(message: ChatMessage) {
    try {
      await request("/api/reports", token, { method: "POST", body: JSON.stringify({ userId: message.user.id, messageId: message.id }) });
      setNotice("運営に届けました。確認ありがとう。");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "通報できませんでした。");
    }
  }

  async function mute(message: ChatMessage) {
    if (!window.confirm(`${message.user.nickname} さんを10分間ミュートしますか？\n確認してから実行してください。`)) return;
    try {
      await request(import.meta.env.PROD ? "/api/mute" : "/api/moderation/mute", token, {
        method: "POST",
        body: JSON.stringify({ userId: message.user.id, messageId: message.id })
      });
      setNotice("10分間の発言停止にしました。");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "ミュートできませんでした。");
    }
  }

  const moderator = user.role === "moderator" || user.role === "admin";
  const pollTotal = table.poll.votes[0] + table.poll.votes[1];
  return <section className="chat-panel pixel-frame">
    <header className="panel-title chat-panel-header"><div><span className="live-dot" />{getTableTopicSummary(table)} <span className="seat-note">テーブルの話題</span></div><button className="leave-seat-button" onClick={onClose}>席を立つ</button></header>
    <div className="poll-card">
      <div className="section-label">みんなの2択</div><strong>{table.poll.question}</strong>
      <div className="poll-options">{table.poll.options.map((option, index) => <button key={option} disabled={table.poll.voted !== undefined} className={table.poll.voted === index ? "voted" : ""} onClick={() => void vote(index)}>
        {option}<small>{pollTotal ? ` ${table.poll.votes[index]}票` : " 投票"}</small>
      </button>)}</div>
    </div>
    <div className="topic-prompt">🃏 お題カード <b>{table.poll.question}</b><span>気軽にひとことどうぞ</span></div>
    <div className="chat-messages" ref={listRef}>
      {!messages.length && <p className="empty-chat">まだ会話はありません。お題から始めてみよう 🎸</p>}
      {messages.map((message) => <article className={`chat-message ${message.user.id === user.id ? "own-message" : ""}`} key={message.id}>
        <div className="message-head"><span className="avatar-mini" style={{ backgroundColor: message.user.avatarColor }} />{message.user.nickname} <small>{message.user.part}</small></div>
        <p>{message.body}</p>
        {message.user.id !== user.id && <details className="message-menu"><summary aria-label="発言メニュー">•••</summary>
          <div className="menu-popover">
            <button onClick={() => void report(message)}>① 運営へ1タップ通報</button>
            {moderator && <button onClick={() => void mute(message)}>② 一時発言停止（10分）</button>}
          </div>
        </details>}
      </article>)}
    </div>
    {notice && <button className="inline-notice" onClick={() => setNotice("")}>{notice}　×</button>}
    <form className="chat-form" onSubmit={send}><input value={text} onChange={(e) => setText(e.target.value)} maxLength={300} placeholder="みんなにひとこと…" aria-label="チャットメッセージ" /><button className="primary-button">送信</button></form>
    <div className="chat-privacy">このテーブルと立ち見のメンバーに共有されます</div>
  </section>;
}

function BoardScreen({ token, room, refresh }: { token: string; room: RoomState; refresh: () => void }) {
  const [bandName, setBandName] = useState("");
  const [body, setBody] = useState("");
  const [notice, setNotice] = useState("");
  const [posts, setPosts] = useState<BoardPost[]>(room.boards);
  useEffect(() => {
    let active = true;
    void request<{ posts: BoardPost[] }>("/api/board", token).then((result) => {
      if (active) setPosts(result.posts);
    }).catch((error: unknown) => {
      setNotice(error instanceof Error ? error.message : "黒板を読み込めませんでした。");
    });
    return () => { active = false; };
  }, [token]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const result = await request<{ post: BoardPost }>("/api/board", token, { method: "POST", body: JSON.stringify({ bandName, body }) });
      setPosts((current) => [result.post, ...current]);
      setBandName(""); setBody(""); setNotice("黒板に書き込みました（3日間掲示）。"); refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "投稿できませんでした。");
    }
  }
  return <section className="feature-page">
    <div className="feature-heading"><span>COMMUNITY BOARD</span><h2>駅前の対バン黒板</h2><p>合同ライブや対バンの募集。投稿は3日後に自動で消えます。</p></div>
    <form className="board-form pixel-frame" onSubmit={submit}><label>バンド名<input required maxLength={40} value={bandName} onChange={(e) => setBandName(e.target.value)} placeholder="例：放課後アンプ" /></label><label>募集内容<textarea required maxLength={180} value={body} onChange={(e) => setBody(e.target.value)} placeholder="やりたいライブや探しているバンドなど" /></label><div className="row-between"><small>{notice || "個人SNSや連絡先は書かないでね"}</small><button className="primary-button">黒板に書く</button></div></form>
    <div className="board-list">{posts.length ? posts.map((post) => <article className="board-post pixel-frame" key={post.id}><div className="board-post-meta">{post.schoolName} ・ {post.part} <span>あと {Math.max(1, Math.ceil((Date.parse(post.expiresAt) - Date.now()) / 86400000))}日</span></div><h3>{post.bandName}</h3><p>{post.body}</p></article>) : <div className="empty-card">黒板はまだまっさら。最初の募集を書いてみよう！</div>}</div>
  </section>;
}

function CardsScreen({ room, token, user, refresh }: { room: RoomState; token: string; user: User; refresh: () => void }) {
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState(false);
  const members = useMemo(() => room.members.filter((member) => member.bandName), [room.members]);
  const ownCard = room.members.find((member) => member.id === user.id);
  const [profile, setProfile] = useState({
    bandName: ownCard?.bandName || "",
    activityArea: ownCard?.activityArea || "",
    tagline: ownCard?.tagline || "",
    officialInstagram: ownCard?.officialInstagram || "",
    officialX: ownCard?.officialX || "",
    officialYouTube: ownCard?.officialYouTube || ""
  });
  useEffect(() => {
    if (editing) return;
    setProfile({
      bandName: ownCard?.bandName || "",
      activityArea: ownCard?.activityArea || "",
      tagline: ownCard?.tagline || "",
      officialInstagram: ownCard?.officialInstagram || "",
      officialX: ownCard?.officialX || "",
      officialYouTube: ownCard?.officialYouTube || ""
    });
  }, [ownCard, editing]);
  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    try {
      await request("/api/profile", token, { method: "POST", body: JSON.stringify(profile) });
      setEditing(false);
      setNotice("名刺を保存しました。");
      refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "名刺を保存できませんでした。");
    }
  }
  async function offer(bandName: string) {
    try {
      const result = await request<{ message: string }>("/api/offers", token, { method: "POST", body: JSON.stringify({ bandName }) });
      setNotice(result.message);
      if (room.contactUrl) window.open(room.contactUrl, "_blank", "noopener,noreferrer");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "オファーできませんでした。");
    }
  }
  return <section className="feature-page">
    <div className="feature-heading"><span>BAND CARDS</span><h2>部活名刺</h2><p>バンド名・高校・パートの名刺。個人SNSの交換はありません。</p></div>
    {notice && <p className="inline-notice">{notice}</p>}
    <button className="primary-button card-edit-button" onClick={() => setEditing(true)}>名刺を編集する</button>
    {editing && <div className="profile-edit-backdrop" role="presentation" onClick={() => setEditing(false)}>
      <form className="profile-edit-dialog pixel-frame" onSubmit={(event) => void saveProfile(event)} onClick={(event) => event.stopPropagation()}>
        <h3>自分の名刺を編集</h3>
        <label>バンド名 / 部活名<input maxLength={40} value={profile.bandName} onChange={(event) => setProfile({ ...profile, bandName: event.target.value })} /></label>
        <label>活動エリア<input maxLength={60} value={profile.activityArea} onChange={(event) => setProfile({ ...profile, activityArea: event.target.value })} placeholder="例：千葉市・船橋市" /></label>
        <label>一言メッセージ<textarea maxLength={120} value={profile.tagline} onChange={(event) => setProfile({ ...profile, tagline: event.target.value })} placeholder="合同ライブ希望条件など" /></label>
        <label>公式Instagram URL / ID<input maxLength={120} value={profile.officialInstagram} onChange={(event) => setProfile({ ...profile, officialInstagram: event.target.value })} placeholder="URL または @アカウントID" /></label>
        <label>公式X URL<input maxLength={160} value={profile.officialX} onChange={(event) => setProfile({ ...profile, officialX: event.target.value })} /></label>
        <label>公式YouTube URL<input maxLength={160} value={profile.officialYouTube} onChange={(event) => setProfile({ ...profile, officialYouTube: event.target.value })} /></label>
        <div className="row-between"><button type="button" className="text-button" onClick={() => setEditing(false)}>キャンセル</button><button className="primary-button">保存する</button></div>
      </form>
    </div>}
    <div className="card-grid">{members.map((member) => <article className="band-card pixel-frame" key={member.id}>
      <div className="card-stamp">LIVE<br />TOGETHER</div><span className="eyebrow">軽音部の名刺</span><h3>{member.bandName}</h3><p>{member.schoolName} ・ {member.part}</p>
      {member.activityArea && <p>活動エリア：{member.activityArea}</p>}
      <blockquote>{member.tagline || "音楽でつながろう！"}</blockquote>
      <div className="official-links">
        {member.officialInstagram && <a href={member.officialInstagram} target="_blank" rel="noopener noreferrer">公式Instagram ↗</a>}
        {member.officialX && <a href={member.officialX} target="_blank" rel="noopener noreferrer">公式X ↗</a>}
        {member.officialYouTube && <a href={member.officialYouTube} target="_blank" rel="noopener noreferrer">公式YouTube ↗</a>}
      </div>
      <button className="primary-button" disabled={member.id === user.id} onClick={() => void offer(member.bandName)}>公式窓口からオファー</button>
    </article>)}</div>
    {!members.length && <div className="empty-card">名刺はこれから増えていきます。</div>}
  </section>;
}

function AdminScreen({ room, token, refresh }: { room: RoomState; token: string; refresh: () => void }) {
  const [notice, setNotice] = useState("");
  async function adminAction(path: string, body: object) {
    try {
      await request(path, token, { method: "POST", body: JSON.stringify(body) });
      setNotice("設定を更新しました。"); refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "操作に失敗しました。");
    }
  }
  return <section className="feature-page">
    <div className="feature-heading"><span>STAFF ONLY</span><h2>運営ダッシュボード</h2><p>報告を確認し、安全な部室運営をサポート。</p></div>
    {notice && <p className="inline-notice">{notice}</p>}
    {room.closedByAdmin && <div className="alert-strip">全室を緊急閉鎖中です。</div>}
    <div className="admin-controls pixel-frame">
      <div><div><b>テスト用 常時オープン</b><small>通常営業：水・土 20:30〜21:30</small></div><button className="toggle-button" onClick={() => void adminAction("/api/admin/always-open", { alwaysOpen: !room.alwaysOpen })}>{room.alwaysOpen ? "ON" : "OFF"}</button></div>
      <div><div><b>全室の緊急シャットダウン</b><small>参加者の接続中チャットを閉鎖します</small></div><button className="danger-button" onClick={() => void adminAction("/api/admin/shutdown", { closed: !room.closedByAdmin })}>{room.closedByAdmin ? "閉鎖を解除" : "全室を閉鎖"}</button></div>
    </div>
    <h3 className="subheading">届いている通報 <span className="count-badge">{room.reports.length}</span></h3>
    <div className="report-list">{room.reports.length ? room.reports.map((report) => <article className="report-item" key={report.id}><b>{report.reportedNickname}</b><span>報告者 {report.reporter}</span><small>{new Date(report.createdAt).toLocaleString("ja-JP")}</small></article>) : <div className="empty-card">未対応の通報はありません。</div>}</div>
    <h3 className="subheading">一時ミュート <span className="count-badge">{room.mutedUsers.length}</span></h3>
    <div className="report-list">{room.mutedUsers.map((muted) => <article className="report-item" key={muted.id}><b>{muted.nickname}</b><small>解除予定 {new Date(muted.mutedUntil).toLocaleTimeString("ja-JP")}</small><button className="text-button" onClick={() => void adminAction("/api/admin/unmute", { userId: muted.id })}>ミュート解除</button></article>)}</div>
  </section>;
}

function AdvisorScreen({ token, schoolName }: { token: string; schoolName: string }) {
  const [invites, setInvites] = useState<AdvisorInvite[]>([]);
  const [schoolRegistrations, setSchoolRegistrations] = useState<AdvisorSchoolRegistration[]>([]);
  const [reports, setReports] = useState<Report[]>([]);
  const [safetyEvents, setSafetyEvents] = useState<AdvisorSafetyEvent[]>([]);
  const [label, setLabel] = useState("");
  const [inviteSchool, setInviteSchool] = useState(schoolName);
  const [passphrase, setPassphrase] = useState("");
  const [role, setRole] = useState<"member" | "sub_mod">("member");
  const [maxUses, setMaxUses] = useState(25);
  const [expiresAt, setExpiresAt] = useState(defaultInviteExpiry);
  const [issuedCode, setIssuedCode] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [processingRegistrationId, setProcessingRegistrationId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [inviteResult, activity, registrationResult] = await Promise.all([
        request<{ invites: AdvisorInvite[] }>("/api/advisor/invites", token),
        request<{ reports: Report[]; safetyEvents: AdvisorSafetyEvent[] }>("/api/advisor/activity", token),
        request<{ registrations: AdvisorSchoolRegistration[] }>("/api/advisor/school-registrations", token)
      ]);
      setInvites(inviteResult.invites);
      setReports(activity.reports);
      setSafetyEvents(activity.safetyEvents);
      setSchoolRegistrations(registrationResult.registrations);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "顧問ページを読み込めませんでした。");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function createInvite(event: FormEvent) {
    event.preventDefault();
    setCreating(true);
    setError("");
    setNotice("");
    try {
      const result = await request<{ code: string }>("/api/advisor/invites", token, {
        method: "POST",
        body: JSON.stringify({
          label,
          schoolName: inviteSchool,
          passphrase,
          role,
          maxUses,
          expiresAt: new Date(expiresAt).toISOString()
        })
      });
      setIssuedCode(result.code);
      setNotice("招待コードを発行しました。コードはこの画面でのみ表示されます。");
      setPassphrase("");
      setLabel("");
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "招待コードを発行できませんでした。");
    } finally {
      setCreating(false);
    }
  }

  async function deactivateInvite(invite: AdvisorInvite) {
    if (!window.confirm(`「${invite.label}」を停止しますか？新規入室に使えなくなります。`)) return;
    setError("");
    setNotice("");
    try {
      await request(`/api/advisor/invites/${invite.id}/deactivate`, token, { method: "POST", body: JSON.stringify({}) });
      setNotice("招待コードを停止しました。");
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "招待コードを停止できませんでした。");
    }
  }

  async function decideSchoolRegistration(registration: AdvisorSchoolRegistration, decision: "approve" | "reject") {
    const action = decision === "approve" ? "申請を承認" : "申請を却下";
    if (!window.confirm(`${registration.school_name} の申請を${action}しますか？`)) return;
    setProcessingRegistrationId(registration.id);
    setError("");
    setNotice("");
    try {
      const result = await request<{ setupUrl?: string; emailStatus?: "sent" | "failed" | "not_configured" }>(
        `/api/advisor/school-registrations/${registration.id}/${decision}`,
        token,
        { method: "POST", body: JSON.stringify({}) }
      );
      setNotice(decision === "reject"
        ? "申請を却下しました。"
        : result.emailStatus === "sent"
          ? "申請を承認し、登録先メールアドレスへ設定URLを送信しました。"
          : `申請を承認しました。登録用URLを手動で共有してください: ${result.setupUrl || "URLを取得できませんでした"}`);
      await refresh();
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "申請を処理できませんでした。";
      await refresh();
      setError(message);
    } finally {
      setProcessingRegistrationId(null);
    }
  }

  return <section className="feature-page advisor-page">
    <div className="feature-heading"><span>ADVISOR ONLY · STAFF DESK</span><h2>顧問用ページ</h2><p>招待の発行と、安全確認の記録を管理します。</p></div>
    <div className="advisor-toolbar">
      <p>運営権限で保護されています。招待コードはDBにハッシュ保存され、発行時のみ表示されます。</p>
      <button className="primary-button" type="button" onClick={() => void refresh()} disabled={loading}>再読み込み</button>
    </div>
    {notice && <p className="inline-notice" role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}

    <h3 className="subheading">学校登録申請 <span className="count-badge">{schoolRegistrations.filter((registration) => registration.status === "pending").length}</span></h3>
    {schoolRegistrations.length ? <div className="report-list">{schoolRegistrations.map((registration) => {
      const canApprove = registration.status === "pending";
      const status = registration.status === "pending"
        ? "審査待ち"
        : registration.status === "rejected" ? "却下" : "承認済み";
      const notification = registration.notification_status === "sent"
        ? "登録用URL送信済み"
        : registration.notification_status === "failed" ? "登録用URLはDiscordで手動共有可能"
          : registration.notification_status === "pending" ? "登録用URL送信中" : "";
      return <article className="report-item" key={registration.id}>
        <b>{registration.source === "tutti" ? "Tutti連携" : "学校登録"} · {registration.school_name} · {registration.club_name}</b>
        {registration.source === "tutti"
          ? <span>Tutti管理者メール: {registration.tutti_admin_email}</span>
          : <>
              <span>{registration.applicant_name}（{registration.applicant_role}）</span>
              <span>申請者: {registration.applicant_email} · 顧問: {registration.advisor_email}</span>
            </>}
        {registration.activity_memo && <span>{registration.activity_memo}</span>}
        <small>{new Date(registration.submitted_at).toLocaleString("ja-JP")} · {status}{notification ? ` · ${notification}` : ""}</small>
        {canApprove && <button className="primary-button" type="button" disabled={processingRegistrationId !== null} onClick={() => void decideSchoolRegistration(registration, "approve")}>
          {processingRegistrationId === registration.id ? "処理中…" : "承認して登録用URLを送信"}
        </button>}
        {registration.status === "pending" && <button className="danger-button" type="button" disabled={processingRegistrationId !== null} onClick={() => void decideSchoolRegistration(registration, "reject")}>却下</button>}
      </article>;
    })}</div> : <p className="empty-card">学校登録申請はありません。</p>}

    <h3 className="subheading">招待コードを発行</h3>
    <form className="advisor-invite-form pixel-frame" onSubmit={(event) => void createInvite(event)}>
      <label>ラベル<input required maxLength={80} value={label} onChange={(event) => setLabel(event.target.value)} placeholder="例：1年バンド用" /></label>
      <label>対象校<input required maxLength={100} value={inviteSchool} onChange={(event) => setInviteSchool(event.target.value)} /></label>
      <div className="advisor-form-grid">
        <label>入室合言葉<input required type="password" minLength={16} maxLength={256} value={passphrase} onChange={(event) => setPassphrase(event.target.value)} autoComplete="new-password" /></label>
        <label>招待する権限<select value={role} onChange={(event) => setRole(event.target.value === "sub_mod" ? "sub_mod" : "member")}>
          <option value="member">一般部員</option><option value="sub_mod">部長（サブモデレーター）</option>
        </select></label>
        <label>最大利用回数<input required type="number" min={1} max={10000} step={1} value={maxUses} onChange={(event) => setMaxUses(Number(event.target.value))} /></label>
        <label>有効期限<input required type="datetime-local" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} /></label>
      </div>
      <button className="primary-button advisor-submit" disabled={creating}>{creating ? "発行中…" : "招待コードを発行する"}</button>
    </form>

    {issuedCode && <aside className="issued-invite pixel-frame" aria-live="polite">
      <b>発行されたコード（今すぐ安全な方法で共有してください）</b>
      <code>{issuedCode}</code>
      <small>画面を離れると再表示できません。合言葉は別途対象者に伝えてください。</small>
    </aside>}

    <h3 className="subheading">招待一覧 <span className="count-badge">{invites.length}</span></h3>
    {loading && !invites.length ? <p className="empty-card">招待一覧を読み込み中…</p> : invites.length
      ? <div className="invite-list">{invites.map((invite) => {
        const expired = Date.parse(invite.expires_at) <= Date.now();
        const exhausted = invite.used_count >= invite.max_uses;
        const state = !invite.is_active ? "停止中" : expired ? "期限切れ" : exhausted ? "上限到達" : "有効";
        return <article className="invite-item pixel-frame" key={invite.id}>
          <div className="invite-item-heading"><div><b>{invite.label}</b><small>{invite.school_name} · {invite.role === "admin" ? "顧問用" : invite.role === "sub_mod" ? "部長用" : "一般部員用"}</small></div><span className={`invite-state ${state === "有効" ? "is-active" : ""}`}>{state}</span></div>
          <p>利用 {invite.used_count} / {invite.max_uses} 回 · 期限 {new Date(invite.expires_at).toLocaleString("ja-JP")}</p>
          <small>管理ID {invite.id.slice(0, 8)} · 招待コードは発行時のみ表示</small>
          {invite.is_active && <button className="danger-button" type="button" onClick={() => void deactivateInvite(invite)}>新規入室を停止</button>}
        </article>;
      })}</div>
      : <p className="empty-card">招待コードはまだありません。</p>}

    <h3 className="subheading">未対応の通報 <span className="count-badge">{reports.length}</span></h3>
    {reports.length ? <div className="report-list">{reports.map((report) => <article className="report-item" key={report.id}>
      <b>{report.reportedNickname}</b><span>報告者 {report.reporter}</span><span>{report.reason}</span><small>{new Date(report.createdAt).toLocaleString("ja-JP")}</small>
    </article>)}</div> : <p className="empty-card">未対応の通報はありません。</p>}

    <h3 className="subheading">安全フィルター・AI検知ログ <span className="count-badge">{safetyEvents.length}</span></h3>
    <p className="advisor-log-note">個人情報の抜粋はマスキング済みです。通知の詳細は運営用Discordも確認してください。</p>
    {safetyEvents.length ? <div className="safety-event-list">{safetyEvents.map((entry) => <article className="safety-event pixel-frame" key={entry.id}>
      <div><b>{entry.event_type === "ai_warning" ? "AI安全警告" : "投稿フィルター遮断"}</b><small>{entry.table_id} · {new Date(entry.created_at).toLocaleString("ja-JP")}</small></div>
      <p>{entry.excerpt}</p>
    </article>)}</div> : <p className="empty-card">安全フィルターの検知ログはありません。</p>}
  </section>;
}

export default function App() {
  const setupPath = window.location.pathname.replace(/\/$/u, "");
  if (setupPath === "/setup" || setupPath === "/setup-passphrase") {
    return <SchoolSetupPage tuttiSetup={setupPath === "/setup-passphrase"} />;
  }
  return <MattiApp />;
}

function SchoolSetupPage({ tuttiSetup }: { tuttiSetup: boolean }) {
  const [link] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return {
      token: params.get("setupToken") || params.get("token") || "",
      challengeId: params.get("challenge") || "",
      manage: params.get("manage") === "1"
    };
  });
  const [setupInfo, setSetupInfo] = useState<{ schoolName: string; clubName: string } | null>(null);
  const [setupInfoError, setSetupInfoError] = useState("");
  const [managementAction, setManagementAction] = useState<"rotate" | "change_passphrase">("rotate");
  const [schoolName, setSchoolName] = useState("");
  const [email, setEmail] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [passphraseConfirm, setPassphraseConfirm] = useState("");
  const [maxUses, setMaxUses] = useState(100);
  const [expiresInDays, setExpiresInDays] = useState(90);
  const [confirmedRotation, setConfirmedRotation] = useState(false);
  const [inviteCode, setInviteCode] = useState("");
  const [completedPassphrase, setCompletedPassphrase] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (link.token) window.history.replaceState(null, "", tuttiSetup ? "/setup-passphrase" : "/setup");
  }, [link.token, tuttiSetup]);

  useEffect(() => {
    if (!tuttiSetup || !link.token || link.manage) return;
    let active = true;
    void fetch("/api/school-setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ operation: "inspect", setupToken: link.token, challengeId: link.challengeId || undefined })
    }).then(async (response) => {
      const result = await response.json() as { schoolName?: string; clubName?: string; source?: string; error?: string };
      if (!response.ok || result.source !== "tutti" || !result.schoolName || !result.clubName) {
        throw new Error(result.error || "専用URLは無効か、期限切れ、または使用済みです。");
      }
      if (active) setSetupInfo({ schoolName: result.schoolName, clubName: result.clubName });
    }).catch((reason: unknown) => {
      if (active) setSetupInfoError(reason instanceof Error ? reason.message : "申請内容を確認できませんでした。");
    });
    return () => { active = false; };
  }, [link.challengeId, link.token, tuttiSetup]);

  const isInitialSetup = Boolean(link.token && !link.manage && !tuttiSetup);
  const isTuttiInitialSetup = Boolean(tuttiSetup && link.token && !link.manage);
  const isManagementLink = Boolean(link.token && link.manage);
  const needsPassphrase = isInitialSetup || isTuttiInitialSetup || (isManagementLink && managementAction !== "rotate");
  const needsInvite = isInitialSetup || (isManagementLink && managementAction !== "change_passphrase");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    setInviteCode("");
    setCopied(false);
    try {
      const body = isTuttiInitialSetup
        ? {
            setupToken: link.token,
            challengeId: link.challengeId || undefined,
            tuttiSetup: true,
            passphrase,
            passphraseConfirm
          }
        : isInitialSetup
        ? {
            setupToken: link.token,
            challengeId: link.challengeId || undefined,
            passphrase,
            passphraseConfirm,
            maxUses,
            expiresInDays
          }
        : isManagementLink
          ? {
              operation: "manage",
              token: link.token,
              challengeId: link.challengeId,
              action: managementAction,
              confirmRotation: managementAction === "rotate" ? confirmedRotation : undefined,
              passphrase: needsPassphrase ? passphrase : undefined,
              passphraseConfirm: needsPassphrase ? passphraseConfirm : undefined,
              maxUses,
              expiresInDays
            }
          : { operation: "request", schoolName, email };
      const response = await fetch("/api/school-setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      const result = await response.json() as {
        ok?: boolean;
        schoolName?: string;
        clubName?: string;
        inviteCode?: string;
        message?: string;
        error?: string;
      };
      if (!response.ok) throw new Error(result.error || "学校設定を完了できませんでした。");
      if (result.inviteCode) {
        setInviteCode(result.inviteCode);
        setCompletedPassphrase(tuttiSetup ? passphrase : "");
        setMessage(tuttiSetup
          ? `${result.schoolName}・${result.clubName} のTutti登録が完了しました。`
          : `${result.schoolName || schoolName || "学校"} の招待コードを発行しました。`);
      } else {
        setMessage(result.message || (managementAction === "change_passphrase"
          ? "学校の合言葉を変更しました。"
          : "登録情報が一致する場合、メールに管理用リンクを送信しました。"));
      }
      if (!tuttiSetup) setPassphrase("");
      setPassphraseConfirm("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "学校設定を完了できませんでした。");
    } finally {
      setBusy(false);
    }
  }

  async function copyInviteCode() {
    try {
      await navigator.clipboard.writeText(inviteCode);
      setCopied(true);
    } catch {
      setError("コピーできませんでした。コードを選択してコピーしてください。");
    }
  }

  return <main className="join-page">
    <section className="join-card pixel-frame school-setup-card" aria-labelledby="school-setup-title">
      <div className="join-card-header">
        <div className="brand-mark" aria-hidden="true">M</div>
        <p className="eyebrow">MATTI SCHOOL ACCESS</p>
        <h1 id="school-setup-title">{isTuttiInitialSetup ? "Tuttiの部室を準備する" : isInitialSetup ? "学校の部室を準備する" : "学校設定・招待コード管理"}</h1>
        <p className="muted">{isTuttiInitialSetup ? "組織の合言葉を設定して、Tutti専用招待コードを発行します。" : isInitialSetup ? "学校の合言葉を設定して、部員用コードを発行します。" : "学校の合言葉と部員用コードを管理します。"}</p>
      </div>

      {inviteCode ? <div className="school-code-result" role="status">
        <h2>{tuttiSetup ? "Tutti専用招待コード" : "招待コード"}</h2>
        <p>{message}</p>
        <output className="school-invite-code">{inviteCode}</output>
        {tuttiSetup && <div className="tutti-credentials">
          <strong>設定した組織の合言葉</strong>
          <output>{completedPassphrase}</output>
          <p>部員には招待コードと合言葉を共有してください。</p>
        </div>}
        <button className="primary-button full-width" type="button" onClick={() => void copyInviteCode()}>
          {copied ? "コピーしました" : "招待コードをコピー"}
        </button>
        {tuttiSetup && <p className="school-setup-note">部員はMattiの「新規登録」で招待コードと合言葉を入力し、プロフィールを作成して入室します。</p>}
        <p className="fine-print">このコードはこの画面でのみ表示されます。安全な方法で部員に共有してください。</p>
      </div> : tuttiSetup && (!link.token || setupInfoError) ? <p className="error" role="alert">
        {setupInfoError || "合言葉設定専用URLにトークンがありません。運営者に再発行を依頼してください。"}
      </p> : <form onSubmit={submit}>
        {isTuttiInitialSetup && <div className="tutti-setup-school" role="status">
          {setupInfo
            ? <><b>登録申請</b><span>{setupInfo.schoolName} ・ {setupInfo.clubName}</span></>
            : <span>申請内容を確認しています…</span>}
        </div>}
        {isManagementLink ? <>
          <label>操作<select value={managementAction} onChange={(event) => {
            setManagementAction(event.target.value as typeof managementAction);
            setConfirmedRotation(false);
          }}>
            <option value="rotate">招待コードを再発行</option>
            <option value="change_passphrase">学校の合言葉を変更</option>
          </select></label>
          <p className="school-setup-note">このリンクは1回のみ有効です。コード再発行後、以前のコードはすぐに無効になります。</p>
          {managementAction === "rotate" && <label className="school-confirmation">
            <input required type="checkbox" checked={confirmedRotation} onChange={(event) => setConfirmedRotation(event.target.checked)} />
            現在の招待コードが直ちに無効になることを確認しました
          </label>}
        </> : isTuttiInitialSetup ? <p className="school-setup-note">この専用URLは一度だけ使用できます。設定完了と同時に無効になります。</p> : isInitialSetup ? <p className="school-setup-note">この専用リンクは1回のみ有効です。設定後、登録メールへの認証リンクから再発行や合言葉変更ができます。</p> : <>
          <label>学校名<input required maxLength={100} value={schoolName} onChange={(event) => setSchoolName(event.target.value)} autoComplete="organization" /></label>
          <label>登録メールアドレス<input required type="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" /></label>
          <p className="school-setup-note">登録情報が一致すると、申請時のメールアドレスにワンタイムURLを送信します。再発行すると以前の招待コードはすぐに無効になります。</p>
        </>}

        {needsPassphrase && <>
          <label>{isTuttiInitialSetup ? "組織の合言葉（部内合言葉）" : "学校の合言葉"}<input required type="password" minLength={16} maxLength={256} value={passphrase} onChange={(event) => setPassphrase(event.target.value)} autoComplete="new-password" placeholder="16文字以上" /></label>
          <label>合言葉（確認）<input required type="password" minLength={16} maxLength={256} value={passphraseConfirm} onChange={(event) => setPassphraseConfirm(event.target.value)} autoComplete="new-password" /></label>
        </>}

        {needsInvite && <div className="form-grid">
          <label>利用回数<input required type="number" min={1} max={10000} value={maxUses} onChange={(event) => setMaxUses(Number(event.target.value))} /></label>
          <label>有効日数<input required type="number" min={1} max={365} value={expiresInDays} onChange={(event) => setExpiresInDays(Number(event.target.value))} /></label>
        </div>}
        {error && <p className="error" role="alert">{error}</p>}
        {message && <p className="school-setup-success" role="status">{message}</p>}
        <button className="primary-button full-width" disabled={busy || (isTuttiInitialSetup && !setupInfo)}>
          {busy ? "処理しています…" : isTuttiInitialSetup
            ? "合言葉を設定してTutti招待コードを発行"
            : isInitialSetup
            ? "合言葉を設定して招待コードを発行"
            : isManagementLink
              ? managementAction === "change_passphrase" ? "合言葉を変更" : "旧コードを無効化して再発行"
              : "認証リンクをメールで受け取る"}
        </button>
      </form>}

      {error && inviteCode && <p className="error" role="alert">{error}</p>}
      <p className="fine-print">メールアカウントのパスワードをMattiが尋ねることはありません。</p>
    </section>
  </main>;
}

function MattiApp() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem("matti-session"));
  const [user, setUser] = useState<User | null>(null);
  const [screen, setScreen] = useState<Screen>(() => window.location.pathname.replace(/\/$/u, "") === "/advisor" ? "advisor" : "cafe");
  const [position, setPosition] = useState<Position>({ x: 48, y: 59 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sittingTableId, setSittingTableId] = useState<string | null>(null);
  const [isMoving, setIsMoving] = useState(false);
  const [facing, setFacing] = useState<AvatarDirection>("down");
  const [walkTarget, setWalkTarget] = useState<Position | null>(null);
  const [departureNotice, setDepartureNotice] = useState<string | null>(null);
  const joystickVector = useRef<Direction>({ x: 0, y: 0 });
  const joystickKnob = useRef<HTMLSpanElement>(null);
  const walkTargetRef = useRef(walkTarget);
  const positionRef = useRef(position);
  const keys = useRef(new Set<string>());
  const { room, setRoom, messages, players, socket, appendMessage, replaceHistory } = useRoom(token, setUser);
  const selectedTable = room?.tables.find((table) => table.id === selectedId) || null;
  const presenceSnapshot = useRef({ position, facing, sittingTableId });
  const initialPositionSynced = useRef(false);
  presenceSnapshot.current = { position, facing, sittingTableId };
  positionRef.current = position;
  walkTargetRef.current = walkTarget;

  function writeJoystickDirection(direction: Direction) {
    joystickVector.current = direction;
    if (joystickKnob.current) {
      joystickKnob.current.style.transform = `translate3d(${direction.x * 20}px, ${direction.y * 20}px, 0)`;
    }
  }

  useEffect(() => {
    initialPositionSynced.current = false;
  }, [token]);

  useEffect(() => {
    if (initialPositionSynced.current || !user) return;
    const presence = players[user.id];
    if (!presence) return;
    setPosition({ x: presence.x, y: presence.y });
    setFacing(presence.direction);
    setSittingTableId(presence.sittingTableId || null);
    setSelectedId(presence.sittingTableId || null);
    initialPositionSynced.current = true;
  }, [players, user]);

  const updateRoomTopic = useCallback((tableId: string, currentTopic: string) => {
    setRoom((current) => current
      ? { ...current, tables: current.tables.map((table) => table.id === tableId ? { ...table, currentTopic } : table) }
      : current);
  }, [setRoom]);

  useEffect(() => {
    if (!token || !room?.open) return;
    const syncPresence = () => {
      const current = presenceSnapshot.current;
      void request("/api/presence", token, {
        method: "POST",
        body: JSON.stringify({
          x: current.position.x,
          y: current.position.y,
          direction: current.facing,
          sittingTableId: current.sittingTableId
        })
      }).catch((error: unknown) => console.error("Player presence sync failed", error));
    };
    syncPresence();
    const timer = window.setInterval(syncPresence, 2000);
    return () => window.clearInterval(timer);
  }, [token, room?.open]);

  useEffect(() => {
    localStorage.removeItem("matti-user");
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      setScreen(window.location.pathname.replace(/\/$/u, "") === "/advisor" ? "advisor" : "cafe");
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    if (screen === "advisor" && user && user.role !== "admin") {
      setScreen("cafe");
      window.history.replaceState(null, "", "/");
    }
  }, [screen, user]);

  useEffect(() => {
    const reset = () => {
      setSelectedId(null);
      setSittingTableId(null);
      socket.current?.emit("table:leave");
    };
    window.addEventListener("matti:daily-reset", reset);
    return () => window.removeEventListener("matti:daily-reset", reset);
  }, [socket]);

  useEffect(() => {
    const forceExit = () => {
      if (!token || departureNotice) return;
      setDepartureNotice("本日の営業時間は終了しました（また水・土 20:30にお待ちしています）");
      socket.current?.emit("table:leave");
      setSelectedId(null);
      setSittingTableId(null);
      writeJoystickDirection({ x: 0, y: 0 });
      walkTargetRef.current = null;
      setWalkTarget(null);
      keys.current.clear();
      leave();
    };
    window.addEventListener("matti:room-closed", forceExit);
    return () => window.removeEventListener("matti:room-closed", forceExit);
  }, [token, departureNotice, socket]);

  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(key)) {
        if (screen !== "cafe") return;
        if ((event.target as HTMLElement).tagName === "INPUT" || (event.target as HTMLElement).tagName === "TEXTAREA") return;
        event.preventDefault(); keys.current.add(key);
        walkTargetRef.current = null;
        setWalkTarget(null);
        if (selectedId || sittingTableId) {
          const sittingTable = room?.tables.find((table) => table.id === sittingTableId);
          if (sittingTable) setPosition(getTableExitPosition(position, sittingTable, room?.tables));
          setSelectedId(null);
          setSittingTableId(null);
          socket.current?.emit("table:leave");
        }
      }
    };
    const keyUp = (event: KeyboardEvent) => keys.current.delete(event.key.toLowerCase());
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", keyUp);
    return () => { window.removeEventListener("keydown", keyDown); window.removeEventListener("keyup", keyUp); };
  }, [screen, selectedId, sittingTableId, position, room, socket]);

  useEffect(() => {
    if (screen !== "cafe" || !room?.open) {
      setIsMoving(false);
      return;
    }
    let frame = 0;
    let previousTime = 0;
    let socketElapsed = 75;
    const moveFrame = (time: number) => {
      const elapsed = previousTime ? Math.min(time - previousTime, 100) : 0;
      previousTime = time;
      const direction = { ...joystickVector.current };
      for (const key of keys.current) {
        if (key === "w" || key === "arrowup") direction.y -= 1;
        if (key === "s" || key === "arrowdown") direction.y += 1;
        if (key === "a" || key === "arrowleft") direction.x -= 1;
        if (key === "d" || key === "arrowright") direction.x += 1;
      }
      const walkTarget = walkTargetRef.current;
      const position = positionRef.current;
      if (!direction.x && !direction.y && walkTarget) {
        const dx = walkTarget.x - position.x;
        const dy = walkTarget.y - position.y;
        const distance = Math.hypot(dx, dy);
        if (distance <= 1.5) {
          walkTargetRef.current = null;
          setWalkTarget(null);
        } else {
          direction.x = dx / distance;
          direction.y = dy / distance;
        }
      }
      const magnitude = Math.hypot(direction.x, direction.y);
      setIsMoving(magnitude > 0);
      if (magnitude && elapsed > 0) {
        const dx = direction.x / magnitude;
        const dy = direction.y / magnitude;
        setFacing(Math.abs(dx) > Math.abs(dy) ? dx < 0 ? "left" : "right" : dy < 0 ? "up" : "down");
        socketElapsed += elapsed;
        if (socketElapsed >= 75) {
          socket.current?.emit("player:move", { x: dx, y: dy });
          socketElapsed %= 75;
        }
        const nextPosition = moveRoomPosition(position, { x: dx * 1.5 * elapsed / 75, y: dy * 1.5 * elapsed / 75 }, room.tables);
        if (nextPosition.x === position.x && nextPosition.y === position.y) {
          walkTargetRef.current = null;
          setWalkTarget(null);
        } else {
          positionRef.current = nextPosition;
          setPosition(nextPosition);
        }
      }
      frame = window.requestAnimationFrame(moveFrame);
    };
    frame = window.requestAnimationFrame(moveFrame);
    return () => window.cancelAnimationFrame(frame);
  }, [screen, socket, room?.open, room?.tables]);

  function join(nextToken: string, nextUser: User) {
    localStorage.setItem("matti-session", nextToken);
    setToken(nextToken);
    setUser(nextUser);
    setSittingTableId(null);
  }

  function navigate(nextScreen: Screen) {
    setScreen(nextScreen);
    const nextPath = nextScreen === "advisor" ? "/advisor" : "/";
    if (window.location.pathname !== nextPath) window.history.pushState(null, "", nextPath);
  }

  function leave() {
    writeJoystickDirection({ x: 0, y: 0 });
    walkTargetRef.current = null;
    keys.current.clear();
    if (token) {
      void request("/api/logout", token, { method: "POST" }).catch((error: unknown) => {
        console.error("Could not revoke the current session", error);
      });
    }
    localStorage.removeItem("matti-session"); localStorage.removeItem("matti-user");
    setScreen("cafe");
    window.history.replaceState(null, "", "/");
    setSelectedId(null); setSittingTableId(null); setRoom(null); setToken(null); setUser(null);
  }

  function updateDirection(event: PointerEvent<HTMLButtonElement>) {
    event.currentTarget.setPointerCapture(event.pointerId);
    writeJoystickDirection(getJoystickDirection(event));
    walkTargetRef.current = null;
    setWalkTarget(null);
    const sittingTable = room?.tables.find((table) => table.id === sittingTableId);
    if (sittingTable) setPosition(getTableExitPosition(position, sittingTable, room?.tables));
    setSelectedId(null);
    setSittingTableId(null);
    socket.current?.emit("table:leave");
  }

  function sitAtTable(table: CafeTable) {
    if (!room?.open || !isNearTableSeat(position, table)) return;
    setPosition(getTableSeatPosition(position, table));
    setSelectedId(table.id);
    setSittingTableId(table.id);
  }

  function leaveTable() {
    const table = room?.tables.find((candidate) => candidate.id === sittingTableId);
    if (table) setPosition(getTableExitPosition(position, table, room?.tables));
    setSelectedId(null);
    setSittingTableId(null);
    socket.current?.emit("table:leave");
  }

  function stopMoving() { writeJoystickDirection({ x: 0, y: 0 }); }

  if (!token || !user) return <>
    <JoinScreen onJoin={join} />
    {departureNotice && <div className="departure-modal" role="alertdialog" aria-modal="true" aria-labelledby="departure-title">
      <section>
        <h2 id="departure-title">本日の営業は終了しました</h2>
        <p>{departureNotice}</p>
        <button className="primary-button" type="button" onClick={() => setDepartureNotice(null)}>ログイン画面へ</button>
      </section>
    </div>}
  </>;

  const isStaff = user.role === "moderator" || user.role === "admin";
  const currentTable = selectedTable;
  const nearbyTable = room?.tables.find((table) => isNearTableSeat(position, table)) || null;
  const nearBoard = Math.hypot((position.x - 83) * 1.1, position.y - 14) < 12;
  const contextAction = room?.open
    ? nearbyTable && sittingTableId !== nearbyTable.id
      ? { kind: "table" as const, table: nearbyTable }
      : nearBoard && !nearbyTable
        ? { kind: "board" as const }
        : null
    : null;
  return <main className={`app-shell${screen === "cafe" ? " cafe-fullscreen" : ""}`}>
    <div className="watermark" aria-hidden="true">{Array.from({ length: 10 }, (_, index) => <span key={index}>{user.schoolName}　{user.id}</span>)}</div>
    <header className="topbar">
      <a className="wordmark" onClick={() => navigate("cafe")}><span className="mini-logo">M</span> Matti <small>CHIBA ROOM</small></a>
      <nav className="top-nav">
        <button className={screen === "cafe" ? "active" : ""} onClick={() => navigate("cafe")}>部室</button>
        <button className={screen === "board" ? "active" : ""} onClick={() => navigate("board")}>対バン黒板</button>
        <button className={screen === "cards" ? "active" : ""} onClick={() => navigate("cards")}>部活名刺</button>
        {user.role === "admin" && <>
          <button className={screen === "admin" ? "active" : ""} onClick={() => navigate("admin")}>運営</button>
          <button className={screen === "advisor" ? "active" : ""} onClick={() => navigate("advisor")}>顧問</button>
        </>}
      </nav>
      <div className="user-area"><span className="online-count"><i />{room?.usersOnline || 0}人</span><button className="user-chip" onClick={leave}><span className="avatar-mini" style={{ backgroundColor: user.avatarColor }} />{user.nickname}<small>退出</small></button></div>
    </header>

    {screen === "cafe" && <div className="cafe-layout">
      <div className="cafe-stage">
        <div className="room-status-badge">千葉の間（{room?.open ? "営業中" : "閉店中"}）</div>
        <div className="room-quick-actions">
          <button type="button" className="room-icon-button" aria-label="🎵 名刺" title="名刺" onClick={() => navigate("cards")}>🎵</button>
          <button type="button" className="room-icon-button" aria-label="🚪 退室" title="退室" onClick={leave}>🚪</button>
        </div>
        {room?.closedByAdmin && <div className="closed-overlay">運営の判断で一時閉室しています</div>}
        <CafeCanvas position={position} tables={room?.tables || []} boards={room?.boards || []} user={user} players={Object.values(players).filter((player) => player.id !== user.id)} sittingTableId={sittingTableId} moving={isMoving} facing={facing} onViewBoard={() => navigate("board")} onTableClick={(table) => {
          if (room?.open) setSelectedId(table.id);
        }} />
        {room?.open && <button
          className="joystick"
          onPointerDown={updateDirection}
          onPointerMove={(event) => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
            writeJoystickDirection(getJoystickDirection(event));
          }}
          onPointerUp={stopMoving} onPointerCancel={stopMoving} onLostPointerCapture={stopMoving}
          aria-label="移動ジョイスティック"><span ref={joystickKnob} /></button>}
        <div className="move-hint">WASD / 矢印キー で移動</div>
        <button
          type="button"
          className={`context-action${contextAction ? " is-visible" : ""}`}
          aria-hidden={!contextAction}
          tabIndex={contextAction ? 0 : -1}
          onClick={() => {
            if (contextAction?.kind === "table") sitAtTable(contextAction.table);
            else if (contextAction?.kind === "board") navigate("board");
          }}
        >{contextAction?.kind === "table" ? "💬 椅子に座る（会話・2択）" : "📋 対バン黒板を見る"}</button>
        {currentTable && sittingTableId === currentTable.id && room?.open && <ChatPanel table={currentTable} messages={messages[currentTable.id] || []} user={user} token={token} socket={socket.current} onMessageSent={appendMessage} onHistoryLoaded={replaceHistory} onTopicUpdated={updateRoomTopic} refresh={() => void request<RoomState>("/api/state", token).then(setRoom)} onClose={leaveTable} />}
      </div>
      <aside className="side-rail">
        <section className="rail-card welcome-rail"><span className="eyebrow">TODAY IN THE ROOM</span><h2>気軽に、音楽の話。</h2><p>話題カードやテーブルの投票から、ゆっくり始めてみよう。</p><div className="rail-divider" /><span className="schedule-label">OPENING HOURS</span><b>水・土　20:30 — 21:30</b><small>営業中はいつでも出入り自由</small></section>
        <section className="rail-card safety-rail"><span>🛟</span><p>個人情報やSNS IDは書き込まないでね。困ったら発言メニューから運営へ。</p></section>
      </aside>
    </div>}
    {screen === "board" && room && <BoardScreen token={token} room={room} refresh={() => void request<RoomState>("/api/state", token).then(setRoom)} />}
    {screen === "cards" && room && <CardsScreen room={room} token={token} user={user} refresh={() => void request<RoomState>("/api/state", token).then(setRoom)} />}
    {screen === "admin" && room && (user.role === "admin" ? <AdminScreen room={room} token={token} refresh={() => void request<RoomState>("/api/state", token).then(setRoom)} /> : <p className="error">運営権限が必要です。</p>)}
    {screen === "advisor" && user.role === "admin" && <AdvisorScreen token={token} schoolName={user.schoolName} />}
    <footer className="app-footer"><span>© Matti · 千葉の間</span><span>安全な部室から、隣の学校の部室へ。</span>{isStaff && <span className="staff-label">STAFF</span>}</footer>
  </main>;
}
