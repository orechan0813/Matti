# Matti

高校軽音部向けの、招待制オンライン交流スペースのMVPです。これはデモ実装で、ユーザー/セッション/投稿はサーバー再起動で消えます。実運用前に永続DB、TLS、運営体制、招待コード配布手順、未成年者向けプライバシー・安全設計を整備してください。

## 1. 構成とアーキテクチャ

```text
src/                         React + TypeScript + Vite（画面・Canvas・Socket.IO client）
server/index.ts              Express API、Socket.IO、インメモリ状態、定期パトロール
server/safety.ts             PII/NGワードの同期遮断、AIプロンプト
server/ai.ts                 OpenAI互換APIによる話題看板・状況要約
server/store.ts              デモ状態・招待/セッション/投稿管理
server/supabase.ts           サーバー専用Supabaseクライアント、招待/プロフィール/セッション/ミュート/通報
server/create-invite.ts      合言葉をハッシュ化して招待を登録するCLI
db/schema.sql                PostgreSQL移行用スキーマ
db/supabase_migration.sql    既存Supabaseテーブルへの追加・RLS・認証RPC
```

- 同一オリジンでUI・REST API・Socket.IOを提供します。招待・プロフィール・セッション・ミュート・通報・話題看板はSupabaseに保存し、チャットの実行時状態などは現在もインメモリです。
- `SUPABASE_SERVICE_ROLE_KEY`はExpressサーバーだけで使用します。マイグレーションは既存テーブルを含む全MattiテーブルのRLSを有効化し、anon/authenticatedの権限と既存ポリシーを除去して、ブラウザーからの直接読み書きを拒否します。フロントエンドは保護されたExpress APIのみを呼び出します。
- 部屋の営業時間は日本時間の水・土 20:30–21:30です。UIの移動範囲だけでなくサーバー側でも移動速度とテーブル接近を確認し、部屋外からのSocket.IO参加を拒否します。
- 入室は招待コード（期限/利用上限/学校紐付け）と部内合言葉を検証し、ニックネーム・パート・色を登録します。個人メール等のアカウント登録やDMはありません。年度は`fiscalYear`として記録します。
- ログイン画面の学校登録申請は入力をサーバーで検証してSupabaseへ保存し、設定されていれば`DISCORD_WEBHOOK_URL`にも通知します。Discord通知が失敗しても保存済み申請として受付を続けます。
- 運営権限の顧問ページで申請を承認/却下できます。承認時は30分・最大25回の招待とランダムな合言葉を発行し、申請者と顧問へResendでメール送信します。メール送信に失敗した場合は招待を停止し、顧問ページから再送できます。
- Vercelでは`/api/school-registration`の同一オリジンFunctionが申請を受け付けます。Vercel Project Settingsのサーバー環境変数に`SUPABASE_URL`と`SUPABASE_SERVICE_ROLE_KEY`を設定し、Discord通知を使う場合は`DISCORD_WEBHOOK_URL`も設定してください。`VITE_API_URL`は設定しないでください。`npm start`/`npm run dev:server`は同じExpress実装を`server.js`経由で起動し、Codespacesではポート3001をprivateで転送します。
- 顧問ページはDBの`admin`ロールだけが閲覧できます。招待コードは曖昧文字を避けて生成し、SHA-256ハッシュのみを保存、発行直後だけ平文を表示します。停止は新規入室を拒否し、既存セッションは期限まで維持します。通報とPIIをマスキングしたフィルター/AI警告ログを顧問ページに表示します。
- 既定の営業日時は水・土の20:30–21:30（サーバー時間）。開室中であることと、参加者の操作をサーバーで認可します。管理者招待のユーザーは常時開室を切替できます。
- 発言ごとにPII/NGワードを同期検査します。テーブルの公開話題看板は、5件以上の新着発言かつ前回更新から60秒以上で更新され、監視サマリーとはデータ経路・表示とも別です。
- 15分ごとの監視要約は運営Webhookにのみ送信します。OpenAIキー未設定時はAI生成をスキップし、看板は固定のお題カードを維持します。
- 連絡先フィルターはNFKC正規化と文脈判定を行い、判定用LLMが利用できない場合はSNS等の曖昧な投稿を通しません。サーバーは年度・セッション期限・営業時間・ミュート・サーバー側の位置を操作ごとに検証します。部長/運営ロールは招待からサーバーセッションに紐づき、画面上のキャッシュは権限の根拠にしません。
- 営業終了、日本時間の日付変更、サーバー起動時にチャット履歴と話題看板をインメモリおよびSupabaseから消去します。リアルタイム遮断・通報・AI警告の抜粋はPIIを伏せて運営Webhookに送ります。Webhook未設定時は外部記録されません。
- Supabase RPC `matti_join_with_invite()` は招待の有効状態・期限・利用上限を原子的に確認し、利用数更新・プロフィール作成・セッション発行をまとめて実施します。`matti_validate_session()` は各REST要求、Socket.IO接続、参加・着席・発言などの保護対象イベントでトークン期限・年度を検証します。招待停止は新規入室のみを止め、既存セッションは期限まで有効です。
- アバター配置・接近判定はCanvas上の簡易表示です。椅子は6席で、立ち見は席数に数えません。移動開始時はチャットを即時閉じます。

## 2. DBスキーマ

既存Supabase構成への追加マイグレーションは[`db/supabase_migration.sql`](./db/supabase_migration.sql)、別構成向けの全テーブル定義は[`db/schema.sql`](./db/schema.sql)を参照してください。Supabase SQL Editorでマイグレーションを一度実行してください。主要テーブル:

| テーブル | 役割 |
|---|---|
| `matti_profiles` | プロフィール、DB側ロール、年度、ミュート、招待参照 |
| `matti_invite_codes` | SHA-256招待コード、ラベル、scrypt合言葉ハッシュ、期限・利用上限 |
| `matti_sessions` | ランダムなセッション資格情報のハッシュ、期限、失効状態 |
| `matti_tables` | 既存テーブルにリアルタイム話題看板・更新時刻を追加 |
| `matti_reports` | 通報者・対象・テーブル・理由・処理状態 |
| `matti_safety_events` | 個人情報をマスキングしたフィルター遮断・AI警告の抜粋 |
| `matti_school_registrations` | 学校登録申請、審査状態、承認者、招待メール送信状態 |
| `matti_seats`, `matti_messages`, `matti_presence`, `matti_cards`, `matti_othello` | 既存テーブル。RLSでクライアント直接アクセスを拒否 |

すべての既存・追加テーブルにクライアント拒否ポリシーを設定します。サーバーがservice-roleで認可後にだけ操作します。テーブル行の`id`はアプリ側テーブルID（`table-1`等）と一致させてください。

## 3. 環境変数

`.env.example`に`SUPABASE_URL`とサーバー専用`SUPABASE_SERVICE_ROLE_KEY`を設定してください。Anon key、`DISCORD_WEBHOOK_URL`、`RESEND_API_KEY`などの秘密情報を`VITE_`変数に置かないでください。申請承認メールを使う場合はサーバーに`RESEND_API_KEY`と`RESEND_FROM_EMAIL`を設定します。Discord通知には`DISCORD_WEBHOOK_URL`を設定します。初期招待は`INVITE_CODE`、`ROOM_PASSPHRASE`、`INVITE_SCHOOL`、`INVITE_ROLE`、`INVITE_MAX_USES`、`INVITE_EXPIRES_AT`を設定して`npm run invite:create`で登録できます。顧問ページの招待発行にはDBの管理者ロールが必要です。招待コード・合言葉はそれぞれ20文字・16文字以上のランダム値を使ってください。

## 4. 実装ステップ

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

Vercelでは静的フロントエンドと`api/school-registration.ts`がデプロイされます。VercelのProduction/Preview環境ごとに`SUPABASE_URL`と`SUPABASE_SERVICE_ROLE_KEY`を設定し、必要なら`DISCORD_WEBHOOK_URL`も設定してください。学校登録申請の審査・承認APIと顧問ページの他のAPIはExpressサーバーで提供されるため、承認メールを送るExpress環境には`RESEND_API_KEY`と`RESEND_FROM_EMAIL`も設定します。申請画面は相対パス`/api/school-registration`へ送信するため、Codespacesの転送URLを本番の`VITE_API_URL`に設定する必要はありません。Expressを別オリジンから直接呼ぶ場合は、そのUIのOriginを`CLIENT_ORIGIN`に追加してください。

フィルター・年度境界・日次消去のテストは`npm test`で実行します。
