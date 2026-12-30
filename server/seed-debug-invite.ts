import "dotenv/config";
import { debugFixture } from "./debug-fixture.ts";
import { createPassphraseHash, upsertDebugInvitation } from "./supabase.ts";

if (process.env.NODE_ENV === "production") {
  throw new Error("The debug invite seed is disabled when NODE_ENV=production.");
}

if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured to seed the debug invite.");
}

const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

try {
  const invitationId = await upsertDebugInvitation({
    code: debugFixture.inviteCode,
    label: "開発デバッグ用（ローカル限定）",
    passphraseHash: createPassphraseHash(debugFixture.passphrase),
    schoolName: debugFixture.schoolName,
    maxUses: 100,
    expiresAt
  });
  console.log(`Debug invitation ${invitationId} is active until ${expiresAt}.`);
  console.log(`Join profile: ${debugFixture.nickname} / ${debugFixture.part} / ${debugFixture.bandName} / ${debugFixture.tagline}`);
  console.log("Re-running this command renews the invite and resets its use count.");
} catch (error) {
  console.error("Could not seed the debug invite", error);
  process.exitCode = 1;
}