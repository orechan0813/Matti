import type { AvatarDirection, AvatarId } from "./avatar";

export type Role = "member" | "moderator" | "admin";

export interface User {
  id: string;
  nickname: string;
  schoolName: string;
  bandName: string;
  tagline: string;
  part: string;
  avatarColor: string;
  avatarId: AvatarId;
  fiscalYear: number;
  role: Role;
  activityArea?: string;
  officialInstagram?: string;
  officialX?: string;
  officialYouTube?: string;
}

export interface ChatMessage {
  id: string;
  tableId: string;
  user: Pick<User, "id" | "nickname" | "avatarColor" | "part">;
  body: string;
  createdAt: string;
}

export interface PlayerAvatar {
  id: string;
  nickname: string;
  part: string;
  avatarColor: string;
  avatarId: AvatarId;
  x: number;
  y: number;
  direction: AvatarDirection;
  movingUntil: number;
  sittingTableId?: string | null;
}

export interface CafeTable {
  id: string;
  name: string;
  x: number;
  y: number;
  currentTopic: string | null;
  poll: { question: string; options: [string, string]; votes: [number, number]; voted?: number };
}

export interface BoardPost {
  id: string;
  bandName: string;
  schoolName: string;
  part: string;
  body: string;
  createdAt: string;
  expiresAt: string;
}

export interface Report {
  id: string;
  reporter: string;
  reportedNickname: string;
  reason: string;
  createdAt: string;
}

export interface RoomState {
  currentUser: User;
  open: boolean;
  alwaysOpen: boolean;
  closedByAdmin: boolean;
  message: string;
  tables: CafeTable[];
  boards: BoardPost[];
  reports: Report[];
  mutedUsers: { id: string; nickname: string; mutedUntil: string }[];
  members: Pick<User, "id" | "schoolName" | "bandName" | "part" | "tagline" | "activityArea" | "officialInstagram" | "officialX" | "officialYouTube">[];
  usersOnline: number;
  contactUrl: string;
}
