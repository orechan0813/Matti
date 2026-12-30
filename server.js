const express = require("express");
const cors = require("cors");

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());

app.post("/api/school-registration", async (req, res) => {
  const { schoolName, clubName, advisorName, email, note } = req.body || {};

  if (!schoolName || !clubName || !email) {
    return res.status(400).json({ message: "学校名・部活名・連絡先メールは必須です。" });
  }

  const webhookUrl = process.env.DISCORD_WEBHOOK_URL;
  if (!webhookUrl) {
    console.log("【テスト受信】DISCORD_WEBHOOK_URL 未設定のためログ表示のみ:", req.body);
    return res.status(200).json({ ok: true, message: "受信しました（Webhook未設定のためログ出力）" });
  }

  try {
    const discordRes = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: [
          "**【Matti】新規学校登録の申請が届きました**",
          `・学校名：${schoolName}`,
          `・部活名：${clubName}`,
          `・申請者：${advisorName || "未入力"}`,
          `・連絡先：${email}`,
          `・補足：${note || "なし"}`,
        ].join("\n"),
      }),
    });

    if (!discordRes.ok) {
      return res.status(502).json({ message: "Discord通知の送信に失敗しました。" });
    }

    return res.status(200).json({ ok: true, message: "申請を送信しました！" });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: "サーバーエラーが発生しました。" });
  }
});

app.listen(PORT, () => {
  console.log(`Backend running on http://localhost:${PORT}`);
});
