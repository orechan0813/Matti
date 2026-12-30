import "dotenv/config";
import { createPassphraseHash, insertInvitation } from "./supabase.ts";

const code = process.env.INVITE_CODE;
const passphrase = process.env.ROOM_PASSPHRASE;
const schoolName = process.env.INVITE_SCHOOL;
const configuredRole = process.env.INVITE_ROLE || "member";
const role = configuredRole === "moderator" ? "sub_mod" : configuredRole;
const maxUses = Number(process.env.INVITE_MAX_USES);
const expiresAt = process.env.INVITE_EXPIRES_AT;

if (!code || code.length < 20 || code.length > 128
  || !passphrase || passphrase.length < 16 || passphrase.length > 256 || !schoolName || !expiresAt
  || !["member", "sub_mod", "admin"].includes(role)
  || !Number.isInteger(maxUses) || maxUses < 1
  || !Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now()) {
  throw new Error("Provide valid invite code, passphrase, school, role, max uses, and future expiry in environment.");
}

try {
  await insertInvitation({
    code,
    passphraseHash: createPassphraseHash(passphrase),
    schoolName,
    role: role as "member" | "sub_mod" | "admin",
    maxUses,
    expiresAt: new Date(expiresAt).toISOString()
  });
  console.log("Invite code stored as a hash in matti_invite_codes.");
} catch (error) {
  console.error("Could not create invite code", error);
  process.exitCode = 1;
}
