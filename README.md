# Matti

高校軽音部向けの、招待制オンライン交流スペースのMVPです。これはデモ実装で、ユーザー/セッション/投稿はサーバー再起動で消えます。実運用前に永続DB、TLS、運営体制、招待コード配布手順、未成年者向けプライバシー・安全設計を整備してください。

## 1. 構成とアーキテクチャ

```text
src/                         React + TypeScript + Vite（画面・Canvas・Socket.IO client）
server/index.ts              Express API、Socket.IO、インメモリ状態、定期パトロール
server/room-patrol.ts        プレゼンス集計、AI状況要約、Embed送信・重複防止
server/safety.ts             PII/NGワードの同期遮断、AIプロンプト
server/ai.ts                 OpenAI互換APIによる話題看板・状況要約
server/store.ts              デモ状態・招待/セッション/投稿管理
server/supabase.ts           サーバー専用Supabaseクライアント、招待/プロフィール/セッション/ミュート/通報
server/create-invite.ts      合言葉をハッシュ化して招待を登録するCLI
server/seed-debug-invite.ts  開発用の固定招待を明示登録するCLI
db/schema.sql                PostgreSQL移行用スキーマ
db/supabase_migration.sql    既存Supabaseテーブルへの追加・RLS・認証RPC
```

- UIは同一オリジンのAPIを使います。Express環境ではSocket.IOを使い、Vercelではチャットとプレイヤー状態をSupabase経由のHTTP APIで2.5秒ごとにpollingします。チャット・黒板・アンケート・プレイヤー位置はSupabaseに保存し、ブラウザーからDBへ直接アクセスしません。
- `SUPABASE_SERVICE_ROLE_KEY`はExpressサーバーだけで使用します。マイグレーションは既存テーブルを含む全MattiテーブルのRLSを有効化し、anon/authenticatedの権限と既存ポリシーを除去して、ブラウザーからの直接読み書きを拒否します。フロントエンドは保護されたExpress APIのみを呼び出します。
- 部屋の営業時間は日本時間の水・土 20:30–21:30です。UIの移動範囲だけでなくサーバー側でも移動範囲とテーブル接近を確認し、チャット・投票・黒板操作を認可します。
- 初回登録は招待コード（期限/利用上限/学校紐付け）と部内合言葉を検証し、ニックネーム・パート・色を登録します。登録済みユーザーは学校名・ニックネーム・組織の合言葉でログインし、既存プロフィールと新しいセッションを引き継ぎます。個人メール等のアカウント登録やDMはありません。年度は`fiscalYear`として記録します。
- ログイン画面から学校登録またはTutti連携の申請ができます。Tutti申請は学校名・部活名・Tutti管理者登録メールをSupabaseへ保存し、設定されていればDiscordへ承認／却下ボタン付き通知を送ります。運営者はDiscordとSupabaseで申請内容を確認します。Discord通知が失敗しても保存済み申請として受付を続けます。
- Discordの承認ボタン（および運営権限の顧問ページ）から申請を一度だけ承認できます。24時間有効の設定URLを登録先メールへResendで送信し、メール未設定・送信失敗時はDiscordのエフェメラル応答に手動共有用URLを表示します。Tutti管理者は専用ページで部内合言葉を設定し、最大10,000回・10年間有効のTutti招待コードを発行します。設定用トークンは合言葉と招待コードの発行を一つのDB処理で完了すると同時に使用済みになります。
- Vercelのビルドコマンドは`vercel.json`で`npm run vercel-build`に固定しています。このスクリプトはAPI生成後に`tsc`とViteを直接1回ずつ実行します。チャット・黒板・位置・投票・名刺・通報・ミュートは`/api/community?route=...`に集約します。個別ルート（`/api/join`、`/api/login`、`/api/state`、`/api/admin-room-override`、`/api/school-registration`、`/api/discord-interactions`、`/api/school-setup`、`/api/room-patrol`）と合わせ、`npm run bundle:vercel-api`で生成した`api/*.js`はGit管理します。`/api/discord-interactions`をDiscordアプリのInteractions Endpoint URLに設定してください。Vercel Project Settingsのサーバー環境変数に`SUPABASE_URL`、`SUPABASE_SERVICE_ROLE_KEY`、`ADMIN_OVERRIDE_KEY`、`DISCORD_WEBHOOK_URL`、`CRON_SECRET`、`DISCORD_BOT_TOKEN`、`DISCORD_CHANNEL_ID`、`DISCORD_PUBLIC_KEY`、`DISCORD_ADMIN_USER_ID`、`MATTI_APP_URL`、`RESEND_API_KEY`、`RESEND_FROM_EMAIL`を設定します。`ADMIN_OVERRIDE_KEY`、`DISCORD_WEBHOOK_URL`、`CRON_SECRET`は十分に長いランダム値を使い、`VITE_`変数やクライアントコードに置かないでください。`VITE_API_URL`は設定しないでください。`npm start`/`npm run dev:server`は同じAPI実装をExpress経由で起動し、Codespacesではポート3001をprivateで転送します。
- 顧問ページはDBの`admin`ロールだけが閲覧できます。招待コードは曖昧文字を避けて生成し、SHA-256ハッシュのみを保存、発行直後だけ平文を表示します。停止は新規入室を拒否し、既存セッションは期限まで維持します。通報とPIIをマスキングしたフィルター/AI警告ログを顧問ページに表示します。
- 既定の営業日時は水・土の20:30–21:30（サーバー時間）。開室中であることと、参加者の操作をサーバーで認可します。管理者招待のユーザーは常時開室を切替できます。
- 発言ごとにPII/NGワードを同期検査します。テーブルの公開話題看板は、5件以上の新着発言かつ前回更新から60秒以上で更新され、監視サマリーとはデータ経路・表示とも別です。
- 15分ごとの監視要約は運営Webhookにのみ送信します。OpenAIキー未設定時はAI生成をスキップし、看板は固定のお題カードを維持します。
- 部室パトロールは毎分、開室開始から5・20・35・50分の枠を確認し、直近15秒以内のSupabaseプレゼンスを集計してEmbedを送信します。送信枠はSupabaseに記録してExpress/Vercel間の重複を防ぎ、個人情報・生ログは送信しません。`DISCORD_WEBHOOK_URL`と`CRON_SECRET`はサーバー環境変数に設定し、Supabaseマイグレーションを再適用してください。
- 連絡先フィルターはNFKC正規化と文脈判定を行い、判定用LLMが利用できない場合はSNS等の曖昧な投稿を通しません。サーバーは年度・セッション期限・営業時間・ミュート・サーバー側の位置を操作ごとに検証します。部長/運営ロールは招待からサーバーセッションに紐づき、画面上のキャッシュは権限の根拠にしません。
- 営業終了、日本時間の日付変更、サーバー起動時にチャット履歴と話題看板をインメモリおよびSupabaseから消去します。リアルタイム遮断・通報・AI警告の抜粋はPIIを伏せて運営Webhookに送ります。Webhook未設定時は外部記録されません。
- Supabase RPC `matti_join_with_invite()` は招待の有効状態・期限・利用上限を原子的に確認し、利用数更新・プロフィール作成・セッション発行をまとめて実施します。`POST /api/login`は学校名とニックネームで既存プロフィールを特定し、紐づく招待または学校の合言葉ハッシュを検証して新しいセッションを発行します。同じ学校内でプロフィールが重複する場合はログインを拒否します。`matti_validate_session()` は各REST要求、Socket.IO接続、参加・着席・発言などの保護対象イベントでトークン期限・年度を検証します。招待停止は新規入室のみを止め、既存セッションは期限まで有効です。
- アバター配置・接近判定はCanvas上の簡易表示です。椅子は6席で、立ち見は席数に数えません。移動開始時はチャットを即時閉じます。

## 2. DBスキーマ

既存Supabase構成への追加マイグレーションは[`db/supabase_migration.sql`](./db/supabase_migration.sql)、別構成向けの全テーブル定義は[`db/schema.sql`](./db/schema.sql)を参照してください。Supabase SQL Editorでマイグレーションを一度実行してください。臨時開閉APIを使う場合は、更新済みマイグレーションを再実行して`matti_room_overrides`を作成してください。主要テーブル:

| テーブル | 役割 |
|---|---|
| `matti_profiles` | プロフィール、DB側ロール、年度、ミュート、招待参照、公式SNSリンク、活動エリア |
| `matti_invite_codes` | SHA-256招待コード、ラベル、scrypt合言葉ハッシュ、期限・利用上限 |
| `matti_sessions` | ランダムなセッション資格情報のハッシュ、期限、失効状態 |
| `matti_tables` | 既存テーブルにリアルタイム話題看板・更新時刻を追加 |
| `matti_reports` | 通報者・対象・テーブル・理由・処理状態 |
| `matti_safety_events` | 個人情報をマスキングしたフィルター遮断・AI警告の抜粋 |
| `matti_http_chat_messages` | Vercel HTTPチャット履歴 |
| `matti_board_posts` | 3日間掲示する対バン募集 |
| `matti_room_presence` | オンラインプレイヤーの位置・着席状態 |
| `matti_room_patrol_slots` | パトロール送信枠の重複防止・結果記録 |
| `matti_poll_votes` | テーブルごとの2択投票 |
| `matti_room_overrides` | 学校別または全体の一時開閉状態と有効期限 |
| `matti_school_registrations` | 学校／Tutti登録申請、Tutti管理者メール、審査状態、承認者、登録用URL送信状態 |
| `matti_school_setup_tokens` | 学校／Tutti設定専用URLのSHA-256ハッシュ、期限、使用済み状態 |
| `matti_seats`, `matti_messages`, `matti_presence`, `matti_cards`, `matti_othello` | 既存テーブル。RLSでクライアント直接アクセスを拒否 |

すべての既存・追加テーブルにクライアント拒否ポリシーを設定します。サーバーがservice-roleで認可後にだけ操作します。テーブル行の`id`はアプリ側テーブルID（`table-1`等）と一致させてください。

## 3. 環境変数

`.env.example`に`SUPABASE_URL`とサーバー専用`SUPABASE_SERVICE_ROLE_KEY`を設定してください。オーナー専用の臨時開閉APIには秘密情報`ADMIN_OVERRIDE_KEY`が必須です。十分に長いランダム値を使い、未設定時はAPIが拒否します。Anon key、Discord Bot credentials、`RESEND_API_KEY`などの秘密情報を`VITE_`変数に置かないでください。承認URLを生成するには`MATTI_APP_URL`が必要です。メール自動送信には`RESEND_API_KEY`と`RESEND_FROM_EMAIL`を設定してください。未設定または送信失敗時はDiscordのエフェメラル応答にURLを表示します。DiscordにはBotの`DISCORD_BOT_TOKEN`、投稿先の`DISCORD_CHANNEL_ID`、Interactions署名検証用の`DISCORD_PUBLIC_KEY`、操作を許可するDiscordユーザーIDの`DISCORD_ADMIN_USER_ID`を設定します。初期招待は`INVITE_CODE`、`ROOM_PASSPHRASE`、`INVITE_SCHOOL`、`INVITE_ROLE`、`INVITE_MAX_USES`、`INVITE_EXPIRES_AT`を設定して`npm run invite:create`で登録できます。顧問ページの招待発行にはDBの管理者ロールが必要です。招待コード・合言葉はそれぞれ20文字・16文字以上のランダム値を使ってください。
自動パトロールには`DISCORD_WEBHOOK_URL`と`CRON_SECRET`も設定します。Vercelでは`vercel.json`の毎分Cronが`/api/room-patrol`を呼び出し、`CRON_SECRET`で認証します。Expressでは同じ処理をプロセス内タイマーで実行します。どちらもSupabaseの送信枠記録を共有するため、両環境が同時稼働しても同じ枠は二重送信されません。

### 臨時開閉API

更新済み`db/supabase_migration.sql`を適用し、Vercel Project SettingsまたはExpressサーバーに`ADMIN_OVERRIDE_KEY`を秘密環境変数として設定します。未設定ならAPIは403を返します。`target`には`all`、登録ID（UUID）、または招待に保存された`school_name`を指定します。操作は`open` / `close`、有効時間は省略時60分、上限24時間です。期限切れ後は通常営業時間と`ALWAYS_OPEN`の判定に戻ります。緊急シャットダウン中は臨時オープンより緊急閉鎖が優先されます。

```bash
curl -X POST "$APP_URL/api/admin-room-override" \
	-H "Content-Type: application/json" \
	-H "x-admin-override-key: $ADMIN_OVERRIDE_KEY" \
	-d '{"target":"桜高校","action":"open","durationMinutes":60}'

curl -X POST "$APP_URL/api/admin-room-override" \
	-H "Content-Type: application/json" \
	-H "x-admin-override-key: $ADMIN_OVERRIDE_KEY" \
	-d '{"target":"all","action":"close","durationMinutes":30}'
```

## 4. 開発用固定データ

`.env`にテスト用Supabaseの`SUPABASE_URL`と`SUPABASE_SERVICE_ROLE_KEY`を設定し、`npm run seed:debug-invite`を明示実行すると固定招待を登録できます。このコマンドは`NODE_ENV=production`では実行を拒否し、招待コードはSHA-256、合言葉は既存形式のscryptで保存します。招待は30日有効で、再実行すると期限を更新して利用回数を0に戻します。Vercelで確認する場合も同じ通常の20文字以上の入力検証が適用されます。テスト用のDBにのみ登録してください。

新規登録画面で使う値:

| 項目 | 値 |
|---|---|
| 学校名 | `テスト学校` |
| 招待コード | `MATTI-DEBUG-ORECHAN-2026` |
| 合言葉 | `matti-debug-pass-2026` |
| ニックネーム | `おれちゃん` |
| 担当パート | `Dr` |
| バンド名 | `人間レコード` |
| 名刺のひとこと | `sus4のストラトキャスターシーサイドが好き` |

この固定値は開発用です。本番DBへ登録しないでください。

## 5. 実装ステップ

1. **認証・安全な入室**: 招待期限/人数上限、合言葉、プロフィール、年度、セッションを実装。
2. **カフェ・チャット**: Canvasの部屋/アバター、移動と接近、席、Socket.IOテーブルチャット。移動キー操作でチャットを閉じる。
3. **話題看板・安全**: PII/NGワードの同期遮断、60秒/発言数の看板更新、15分監視Webhook。
4. **交流機能**: 2択投票、お題カード、3日間の対バン黒板、部活名刺/公式窓口プレースホルダー。
5. **運営機能**: 通報、部長権限の一時ミュート、運営の解除/全室閉鎖/常時開室切替。
6. **本番化**: PostgreSQL永続化、認証・権限・レート制限・監査・運用ルールの検証とデプロイ。

Supabase SQL Editorでマイグレーションを実行し、`.env`にSupabase接続情報を設定してから起動してください:

```bash
npm install
cp .env.example .env
npm run dev
```

初期招待は`npm run invite:create`で登録します。部長・運営招待は`INVITE_ROLE=sub_mod`または`INVITE_ROLE=admin`に変更し、別の招待コードで同コマンドを実行してください。各招待コードと合言葉はそれぞれ20文字・16文字以上のランダム値にしてください。

本番ビルドは`npm run build`の後、`NODE_ENV=production npm start`でExpressが`dist/`も配信します。本番ではSupabase URLとservice-role keyが必須です。

VercelのBuild Commandは`npm run vercel-build`を指定してください。`bundle:vercel-api`で生成される8つの`api/*.js`はコミット対象です。マイグレーション適用後、Discord Developer PortalのInteractions Endpoint URLに`https://<domain>/api/discord-interactions`を登録してください。Discord Botには指定チャンネルへのメッセージ送信・編集権限が必要です。入室・ログインAPI、状態取得API、オーナー用臨時開閉API、学校登録申請API、Discord Interactions API、セットアップ完了APIがVercelで動作します。Socket.IOに依存するリアルタイムチャットはExpress環境で動作します。顧問ページの他のAPIはExpressサーバーで提供されるため、顧問APIを使う場合はExpress環境にもSupabaseとResendの環境変数を設定します。申請画面とセットアップ画面は相対パスを使うため、Codespacesの転送URLを本番の`VITE_API_URL`に設定する必要はありません。Expressを別オリジンから直接呼ぶ場合は、そのUIのOriginを`CLIENT_ORIGIN`に追加してください。

フィルター・年度境界・日次消去のテストは`npm test`で実行します。
