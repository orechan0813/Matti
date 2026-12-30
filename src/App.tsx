import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent, type PointerEvent } from "react";
import { io, type Socket } from "socket.io-client";
import type { BoardPost, CafeTable, ChatMessage, PlayerAvatar, Report, RoomState, User } from "./types";

type Screen = "cafe" | "board" | "cards" | "admin";
type Position = { x: number; y: number };
type Direction = { x: number; y: number };

const colors = ["#f3a55a", "#e98691", "#83b8e3", "#9ac87d", "#bf9be8", "#f0d26c"];

async function request<T>(path: string, token: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers
    }
  });
  const result = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(result.error || "通信に失敗しました。");
  return result;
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
    } catch {
      localStorage.removeItem("matti-session");
      localStorage.removeItem("matti-user");
      setUser(null);
    }
  }, [token, setUser]);

  useEffect(() => {
    if (!token) {
      setRoom(null);
      setMessages({});
      setPlayers({});
      return;
    }
    let active = true;
    const socket = io({ auth: { token } });
    socketRef.current = socket;
    void refresh();
    socket.on("room:state", (state: RoomState) => {
      if (active) {
        setRoom(state);
        setUser(state.currentUser);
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
    socket.on("player:moved", (avatar: Pick<PlayerAvatar, "id" | "x" | "y">) => {
      if (active) setPlayers((current) => current[avatar.id]
        ? { ...current, [avatar.id]: { ...current[avatar.id], ...avatar } }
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
    });
    socket.on("moderation:muted", () => window.dispatchEvent(new CustomEvent("matti:notice", { detail: "少しだけ発言をお休み中です。" })));
    socket.on("moderation:unmuted", () => window.dispatchEvent(new CustomEvent("matti:notice", { detail: "発言できるようになりました。" })));
    socket.on("chat:error", ({ message }: { message: string }) => window.dispatchEvent(new CustomEvent("matti:notice", { detail: message })));
    socket.on("table:full", ({ message }: { message: string }) => window.dispatchEvent(new CustomEvent("matti:notice", { detail: message })));
    return () => {
      active = false;
      socket.disconnect();
      socketRef.current = null;
    };
  }, [token, refresh]);

  return { room, setRoom, messages, players, socket: socketRef };
}

function JoinScreen({ onJoin }: { onJoin: (token: string, user: User) => void }) {
  const [inviteCode, setInviteCode] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [nickname, setNickname] = useState("");
  const [part, setPart] = useState("Gt");
  const [bandName, setBandName] = useState("");
  const [tagline, setTagline] = useState("");
  const [avatarColor, setAvatarColor] = useState(colors[0]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ inviteCode, passphrase, nickname, part, bandName, tagline, avatarColor })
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

  return <main className="join-page">
    <div className="join-card pixel-frame">
      <div className="brand-mark">M</div>
      <p className="eyebrow">MUSIC CLUB COMMON ROOM</p>
      <h1>千葉の間へようこそ</h1>
      <p className="muted">招待された現役部員だけの、安心できるオンライン部室。</p>
      <form onSubmit={submit}>
        <label>招待コード<input required value={inviteCode} onChange={(e) => setInviteCode(e.target.value)} autoComplete="off" /></label>
        <label>部内合言葉<input required type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} /></label>
        <div className="form-grid">
          <label>ニックネーム<input required maxLength={16} value={nickname} onChange={(e) => setNickname(e.target.value)} /></label>
          <label>担当パート<select value={part} onChange={(e) => setPart(e.target.value)}>
            <option value="Vo">Vo</option><option value="Gt">Gt</option><option value="Ba">Ba</option><option value="Dr">Dr</option><option value="Key">Key</option><option value="Other">その他</option>
          </select></label>
        </div>
        <label>バンド名 <span className="optional">（名刺用・任意）</span><input maxLength={40} value={bandName} onChange={(e) => setBandName(e.target.value)} /></label>
        <label>名刺のひとこと <span className="optional">（任意）</span><input maxLength={80} value={tagline} onChange={(e) => setTagline(e.target.value)} placeholder="コピー曲・好きな音楽など" /></label>
        <div className="color-row"><span>アバターカラー</span>{colors.map((color) => <button key={color} type="button" aria-label={`色 ${color}`} className={`color-dot ${avatarColor === color ? "chosen" : ""}`} style={{ backgroundColor: color }} onClick={() => setAvatarColor(color)} />)}</div>
        {error && <p className="error">{error}</p>}
        <button className="primary-button full-width" disabled={busy}>{busy ? "確認中…" : "部室に入る　→"}</button>
      </form>
      <p className="fine-print">本名やSNSアカウントなど、個人情報は入力しないでください。</p>
    </div>
  </main>;
}

function CafeCanvas({ position, tables, user, players, onTableClick }: {
  position: Position; tables: CafeTable[]; user: User; players: PlayerAvatar[]; onTableClick: (table: CafeTable) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const ctx = context;
    const width = canvas.width;
    const height = canvas.height;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = "#b98f68"; ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = "#d5b68b"; ctx.fillRect(22, 22, width - 44, height - 44);
    ctx.fillStyle = "#c8a47a";
    for (let x = 26; x < width - 26; x += 64) for (let y = 30; y < height - 24; y += 52) {
      ctx.fillRect(x, y, 3, 3);
    }
    ctx.fillStyle = "#778f78"; ctx.fillRect(40, 42, 150, 70);
    ctx.fillStyle = "#d3d5a5"; ctx.fillRect(47, 49, 136, 56);
    ctx.fillStyle = "#93684c"; ctx.fillRect(207, 48, 12, 72);
    ctx.fillRect(220, 48, 125, 10); ctx.fillRect(220, 80, 125, 10); ctx.fillRect(220, 112, 125, 10);
    ctx.fillStyle = "#f4e3bf"; ctx.font = "bold 15px monospace"; ctx.fillText("CHIBA RECORDS", 54, 80);

    tables.forEach((table) => {
      const x = table.x * width / 100;
      const y = table.y * height / 100;
      ctx.fillStyle = "rgba(77, 54, 42, .25)"; ctx.fillRect(x - 64, y - 16, 128, 52);
      ctx.fillStyle = "#8b553b"; ctx.fillRect(x - 61, y - 23, 122, 42);
      ctx.fillStyle = "#c48a5c"; ctx.fillRect(x - 54, y - 17, 108, 30);
      ctx.fillStyle = "#f6e5c4"; ctx.font = "12px monospace"; ctx.textAlign = "center"; ctx.fillText(table.name, x, y + 1);
      ctx.fillStyle = "#654b3f";
      for (let chair = 0; chair < 6; chair++) {
        const angle = chair * Math.PI / 3;
        const cx = x + Math.cos(angle) * 70;
        const cy = y - 2 + Math.sin(angle) * 34;
        ctx.fillRect(cx - 8, cy - 6, 16, 12);
      }
      if (table.currentTopic) {
        ctx.fillStyle = "#f4edce"; ctx.fillRect(x - 73, y - 58, 146, 22);
        ctx.strokeStyle = "#7a5942"; ctx.strokeRect(x - 73, y - 58, 146, 22);
        ctx.fillStyle = "#493c32"; ctx.font = "bold 12px monospace"; ctx.fillText(table.currentTopic, x, y - 43);
      }
    });
    ctx.textAlign = "left";
    ctx.fillStyle = "#6b4c38"; ctx.fillRect(width - 173, 47, 130, 77);
    ctx.fillStyle = "#efe0bd"; ctx.fillRect(width - 168, 52, 120, 67);
    ctx.fillStyle = "#665340"; ctx.font = "bold 12px monospace"; ctx.fillText("対バン募集", width - 158, 76);
    ctx.font = "10px monospace"; ctx.fillText("黒板コーナー →", width - 158, 98);

    const drawAvatar = (avatar: Pick<PlayerAvatar, "nickname" | "avatarColor" | "x" | "y">) => {
      const px = avatar.x * width / 100;
      const py = avatar.y * height / 100;
      ctx.fillStyle = "rgba(40, 48, 38, .2)"; ctx.fillRect(px - 11, py + 11, 23, 5);
      ctx.fillStyle = "#f1c5a1"; ctx.fillRect(px - 8, py - 17, 16, 15);
      ctx.fillStyle = avatar.avatarColor; ctx.fillRect(px - 10, py - 3, 20, 17);
      ctx.fillStyle = "#30352c"; ctx.fillRect(px - 8, py + 14, 6, 8); ctx.fillRect(px + 2, py + 14, 6, 8);
      ctx.fillStyle = "#fff7e2"; ctx.font = "11px monospace"; ctx.textAlign = "center"; ctx.fillText(avatar.nickname, px, py - 23);
    };
    players.forEach(drawAvatar);
    drawAvatar({ nickname: user.nickname, avatarColor: user.avatarColor, ...position });
    ctx.save();
    ctx.globalAlpha = 0.075;
    ctx.fillStyle = "#18271e";
    ctx.font = "bold 12px monospace";
    ctx.textAlign = "center";
    for (let y = 170; y < height; y += 150) {
      for (let x = 70; x < width; x += 310) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(-Math.PI / 7);
        ctx.fillText(`${user.schoolName} · ${user.id}`, 0, 0);
        ctx.restore();
      }
    }
    ctx.restore();
    ctx.textAlign = "left";
  }, [position, tables, user, players]);

  function clickMap(event: MouseEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width * 100;
    const y = (event.clientY - rect.top) / rect.height * 100;
    const nearby = tables.find((table) => Math.hypot((table.x - x) * 1.1, table.y - y) < 10);
    if (nearby && Math.hypot((nearby.x - position.x) * 1.1, nearby.y - position.y) < 16) onTableClick(nearby);
  }

  return <canvas ref={canvasRef} className="cafe-canvas" width={1000} height={620} onClick={clickMap} aria-label="千葉の間のカフェ空間" />;
}

function ChatPanel({ table, messages, user, token, socket, onClose, refresh }: {
  table: CafeTable; messages: ChatMessage[]; user: User; token: string; socket: Socket | null;
  onClose: () => void; refresh: () => void;
}) {
  const [text, setText] = useState("");
  const [notice, setNotice] = useState("");
  const [sitting, setSitting] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    socket?.emit("table:join", table.id);
    return () => { socket?.emit("table:leave"); };
  }, [table.id, socket]);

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
      await request(`/api/tables/${table.id}/vote`, token, { method: "POST", body: JSON.stringify({ choice }) });
      refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "投票できませんでした。");
    }
  }

  function send(event: FormEvent) {
    event.preventDefault();
    if (!text.trim() || !socket) return;
    socket.emit("chat:send", { tableId: table.id, body: text });
    setText("");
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
      await request("/api/moderation/mute", token, {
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
    <header className="panel-title"><div><span className="live-dot" />{table.name}テーブル <span className="seat-note">6席・立ち見OK</span></div><button className="icon-button" aria-label="チャットを閉じる" onClick={onClose}>×</button></header>
    <div className="poll-card">
      <div className="section-label">みんなの2択</div><strong>{table.poll.question}</strong>
      <div className="poll-options">{table.poll.options.map((option, index) => <button key={option} disabled={table.poll.voted !== undefined} className={table.poll.voted === index ? "voted" : ""} onClick={() => void vote(index)}>
        {option}<small>{pollTotal ? ` ${table.poll.votes[index]}票` : " 投票"}</small>
      </button>)}</div>
    </div>
    <div className="topic-prompt">{table.currentTopic
      ? <>📌 いまの話題 <b>{table.currentTopic}</b></>
      : <>🃏 お題カード <b>{table.poll.question}</b><span>気軽にひとことどうぞ</span></>}</div>
    <button className={`sit-button ${sitting ? "is-sitting" : ""}`} onClick={() => {
      const next = !sitting;
      setSitting(next);
      socket?.emit("table:sit", table.id, next);
    }}>{sitting ? "席を立つ" : "椅子に座る"}　{!sitting && "🪑"}</button>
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
  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      await request("/api/boards", token, { method: "POST", body: JSON.stringify({ bandName, body }) });
      setBandName(""); setBody(""); setNotice("黒板に書き込みました（3日間掲示）。"); refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "投稿できませんでした。");
    }
  }
  return <section className="feature-page">
    <div className="feature-heading"><span>COMMUNITY BOARD</span><h2>駅前の対バン黒板</h2><p>合同ライブや対バンの募集。投稿は3日後に自動で消えます。</p></div>
    <form className="board-form pixel-frame" onSubmit={submit}><label>バンド名<input required maxLength={40} value={bandName} onChange={(e) => setBandName(e.target.value)} placeholder="例：放課後アンプ" /></label><label>募集内容<textarea required maxLength={180} value={body} onChange={(e) => setBody(e.target.value)} placeholder="やりたいライブや探しているバンドなど" /></label><div className="row-between"><small>{notice || "個人SNSや連絡先は書かないでね"}</small><button className="primary-button">黒板に書く</button></div></form>
    <div className="board-list">{room.boards.length ? room.boards.map((post: BoardPost) => <article className="board-post pixel-frame" key={post.id}><div className="board-post-meta">{post.schoolName} ・ {post.part} <span>あと {Math.max(1, Math.ceil((Date.parse(post.expiresAt) - Date.now()) / 86400000))}日</span></div><h3>{post.bandName}</h3><p>{post.body}</p></article>) : <div className="empty-card">黒板はまだまっさら。最初の募集を書いてみよう！</div>}</div>
  </section>;
}

function CardsScreen({ room, token, user }: { room: RoomState; token: string; user: User }) {
  const [notice, setNotice] = useState("");
  const members = useMemo(() => room.members.filter((member) => member.bandName), [room.members]);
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
    <div className="card-grid">{members.map((member) => <article className="band-card pixel-frame" key={member.id}>
      <div className="card-stamp">LIVE<br />TOGETHER</div><span className="eyebrow">軽音部の名刺</span><h3>{member.bandName}</h3><p>{member.schoolName} ・ {member.part}</p><blockquote>{member.tagline || "音楽でつながろう！"}</blockquote>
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

export default function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem("matti-session"));
  const [user, setUser] = useState<User | null>(null);
  const [screen, setScreen] = useState<Screen>("cafe");
  const [position, setPosition] = useState<Position>({ x: 48, y: 59 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [joystick, setJoystick] = useState<Direction>({ x: 0, y: 0 });
  const [walkTarget, setWalkTarget] = useState<Position | null>(null);
  const keys = useRef(new Set<string>());
  const { room, setRoom, messages, players, socket } = useRoom(token, setUser);
  const dismissedTable = useRef<string | null>(null);
  const selectedTable = room?.tables.find((table) => table.id === selectedId) || null;

  useEffect(() => {
    localStorage.removeItem("matti-user");
  }, []);

  useEffect(() => {
    const reset = () => setSelectedId(null);
    window.addEventListener("matti:daily-reset", reset);
    return () => window.removeEventListener("matti:daily-reset", reset);
  }, []);

  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(key)) {
        if (screen !== "cafe") return;
        if ((event.target as HTMLElement).tagName === "INPUT" || (event.target as HTMLElement).tagName === "TEXTAREA") return;
        event.preventDefault(); keys.current.add(key);
        setWalkTarget(null);
        dismissedTable.current = selectedId;
        if (selectedId) { setSelectedId(null); socket.current?.emit("table:leave"); }
      }
    };
    const keyUp = (event: KeyboardEvent) => keys.current.delete(event.key.toLowerCase());
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", keyUp);
    return () => { window.removeEventListener("keydown", keyDown); window.removeEventListener("keyup", keyUp); };
  }, [screen, selectedId, socket]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const direction = { ...joystick };
      for (const key of keys.current) {
        if (key === "w" || key === "arrowup") direction.y -= 1;
        if (key === "s" || key === "arrowdown") direction.y += 1;
        if (key === "a" || key === "arrowleft") direction.x -= 1;
        if (key === "d" || key === "arrowright") direction.x += 1;
      }
      if (!direction.x && !direction.y && walkTarget) {
        const dx = walkTarget.x - position.x;
        const dy = walkTarget.y - position.y;
        const distance = Math.hypot(dx, dy);
        if (distance <= 1.5) {
          setWalkTarget(null);
          return;
        }
        direction.x = dx / distance;
        direction.y = dy / distance;
      }
      const magnitude = Math.hypot(direction.x, direction.y);
      if (magnitude) {
        const dx = direction.x / magnitude;
        const dy = direction.y / magnitude;
        socket.current?.emit("player:move", { x: dx, y: dy });
        setPosition((previous) => ({
          x: Math.max(4, Math.min(96, previous.x + dx * 1.5)),
          y: Math.max(10, Math.min(94, previous.y + dy * 1.5))
        }));
      }
    }, 75);
    return () => window.clearInterval(timer);
  }, [joystick, walkTarget, position, socket]);

  useEffect(() => {
    if (!room || !user || selectedId || screen !== "cafe") return;
    const near = room.tables.find((table) => Math.hypot((table.x - position.x) * 1.1, table.y - position.y) < 13);
    if (dismissedTable.current && near?.id !== dismissedTable.current) dismissedTable.current = null;
    if (near && near.id !== dismissedTable.current) setSelectedId(near.id);
  }, [position, room, selectedId, screen, user]);

  function join(nextToken: string, nextUser: User) {
    localStorage.setItem("matti-session", nextToken);
    setToken(nextToken); setUser(nextUser);
  }

  function leave() {
    if (token) {
      void request("/api/logout", token, { method: "POST" }).catch((error: unknown) => {
        console.error("Could not revoke the current session", error);
      });
    }
    localStorage.removeItem("matti-session"); localStorage.removeItem("matti-user");
    setSelectedId(null); setRoom(null); setToken(null); setUser(null);
  }

  function updateDirection(event: PointerEvent<HTMLButtonElement>) {
    event.currentTarget.setPointerCapture(event.pointerId);
    const rect = event.currentTarget.getBoundingClientRect();
    const dx = (event.clientX - (rect.left + rect.width / 2)) / (rect.width / 2);
    const dy = (event.clientY - (rect.top + rect.height / 2)) / (rect.height / 2);
    setJoystick({ x: Math.max(-1, Math.min(1, dx)), y: Math.max(-1, Math.min(1, dy)) });
    setWalkTarget(null);
    setSelectedId(null);
    dismissedTable.current = selectedId;
    socket.current?.emit("table:leave");
  }

  function stopMoving() { setJoystick({ x: 0, y: 0 }); }

  if (!token || !user) return <JoinScreen onJoin={join} />;

  const isStaff = user.role === "moderator" || user.role === "admin";
  const currentTable = selectedTable;
  return <main className="app-shell">
    <div className="watermark" aria-hidden="true">{Array.from({ length: 10 }, (_, index) => <span key={index}>{user.schoolName}　{user.id}</span>)}</div>
    <header className="topbar">
      <a className="wordmark" onClick={() => setScreen("cafe")}><span className="mini-logo">M</span> Matti <small>CHIBA ROOM</small></a>
      <nav className="top-nav">
        <button className={screen === "cafe" ? "active" : ""} onClick={() => setScreen("cafe")}>部室</button>
        <button className={screen === "board" ? "active" : ""} onClick={() => setScreen("board")}>対バン黒板</button>
        <button className={screen === "cards" ? "active" : ""} onClick={() => setScreen("cards")}>部活名刺</button>
        {user.role === "admin" && <button className={screen === "admin" ? "active" : ""} onClick={() => setScreen("admin")}>運営</button>}
      </nav>
      <div className="user-area"><span className="online-count"><i />{room?.usersOnline || 0}人</span><button className="user-chip" onClick={leave}><span className="avatar-mini" style={{ backgroundColor: user.avatarColor }} />{user.nickname}<small>退出</small></button></div>
    </header>

    {screen === "cafe" && <div className="cafe-layout">
      <div className="cafe-stage">
        <div className="room-caption"><span className="eyebrow">RETRO DOT CAFE</span><h1>千葉の間</h1><p>{room?.open ? "営業中 · 音楽好きとゆるくつながろう" : "ただいま閉店中 · 水曜・土曜 20:30〜21:30"}</p></div>
        {room?.closedByAdmin && <div className="closed-overlay">運営の判断で一時閉室しています</div>}
        <CafeCanvas position={position} tables={room?.tables || []} user={user} players={Object.values(players).filter((player) => player.id !== user.id)} onTableClick={(table) => {
          if (room?.open) setSelectedId(table.id);
        }} />
        {room?.open && <button
          className="joystick"
          onPointerDown={updateDirection}
          onPointerMove={(event) => {
            if (!event.buttons) return;
            const rect = event.currentTarget.getBoundingClientRect();
            setJoystick({
              x: Math.max(-1, Math.min(1, (event.clientX - rect.left - rect.width / 2) / (rect.width / 2))),
              y: Math.max(-1, Math.min(1, (event.clientY - rect.top - rect.height / 2) / (rect.height / 2)))
            });
          }}
          onPointerUp={stopMoving} onPointerCancel={stopMoving} onLostPointerCapture={stopMoving}
          aria-label="移動ジョイスティック"><span style={{ transform: `translate(${joystick.x * 20}px, ${joystick.y * 20}px)` }} /></button>}
        <div className="move-hint">WASD / 矢印キー で移動</div>
        {currentTable && room?.open && <button className="nearby-prompt" onClick={() => setSelectedId(currentTable.id)}>💬 {currentTable.name}の会話に参加</button>}
        {currentTable && room?.open && <ChatPanel table={currentTable} messages={messages[currentTable.id] || []} user={user} token={token} socket={socket.current} refresh={() => void request<RoomState>("/api/state", token).then(setRoom)} onClose={() => {
          dismissedTable.current = currentTable.id;
          setSelectedId(null); socket.current?.emit("table:leave");
        }} />}
      </div>
      <aside className="side-rail">
        <section className="rail-card welcome-rail"><span className="eyebrow">TODAY IN THE ROOM</span><h2>気軽に、音楽の話。</h2><p>話題カードやテーブルの投票から、ゆっくり始めてみよう。</p><div className="rail-divider" /><span className="schedule-label">OPENING HOURS</span><b>水・土　20:30 — 21:30</b><small>営業中はいつでも出入り自由</small></section>
        <section className="rail-card topic-rail"><span className="eyebrow">TABLE TOPICS</span>{room?.tables.map((table) => <button key={table.id} className="topic-link" disabled={!room.open} onClick={() => {
          setSelectedId(null);
          setWalkTarget({ x: table.x - 5, y: table.y + 10 });
        }}><span className="topic-bullet">✦</span><span>{table.currentTopic || table.poll.question}</span><small>{table.name}</small></button>)}</section>
        <section className="rail-card safety-rail"><span>🛟</span><p>個人情報やSNS IDは書き込まないでね。困ったら発言メニューから運営へ。</p></section>
      </aside>
    </div>}
    {screen === "board" && room && <BoardScreen token={token} room={room} refresh={() => void request<RoomState>("/api/state", token).then(setRoom)} />}
    {screen === "cards" && room && <CardsScreen room={room} token={token} user={user} />}
    {screen === "admin" && room && (user.role === "admin" ? <AdminScreen room={room} token={token} refresh={() => void request<RoomState>("/api/state", token).then(setRoom)} /> : <p className="error">運営権限が必要です。</p>)}
    <footer className="app-footer"><span>© Matti · 千葉の間</span><span>安全な部室から、隣の学校の部室へ。</span>{isStaff && <span className="staff-label">STAFF</span>}</footer>
  </main>;
}
