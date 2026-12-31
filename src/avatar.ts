export const avatarIds = [
  "boy_guitar",
  "girl_guitar",
  "boy_plain",
  "girl_plain"
] as const;

export type AvatarId = typeof avatarIds[number];
export type AvatarGender = "male" | "female";
export type AvatarDirection = "down" | "right" | "up" | "left";

const avatarForGender: Record<AvatarGender, { guitar: AvatarId; plain: AvatarId }> = {
  male: { guitar: "boy_guitar", plain: "boy_plain" },
  female: { guitar: "girl_guitar", plain: "girl_plain" }
};

export function getAvatarIdForProfile(part: string, gender: AvatarGender): AvatarId {
  return avatarForGender[gender][part === "Gt" || part === "Ba" ? "guitar" : "plain"];
}

export function isAvatarId(value: unknown): value is AvatarId {
  return typeof value === "string" && avatarIds.some((avatarId) => avatarId === value);
}
