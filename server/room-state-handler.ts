import { tables } from "./store.ts";
import {
  getRoomOverride,
  getSupabaseBoardPosts,
  getSupabaseMutedProfiles,
  getSupabaseProfiles,
  getSupabasePollVotes,
  getSupabaseReports,
  getSupabaseTopics,
  validateSupabaseSession
} from "./supabase.ts";
import { hash } from "./store.ts";
import { isRoomOpenFor, isWithinRoomHours } from "./room-hours.ts";
import type { Report, RoomState, User } from "../src/types.ts";

interface StateRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
}

interface StateResponse {
  setHeader(name: string, value: string): void;
  status(code: number): StateResponse;
  json(body: unknown): void;
  end(): void;
}

export interface RoomStateHandlerDependencies {
  environment: NodeJS.ProcessEnv;
  validateSession: typeof validateSupabaseSession;
  getProfiles: typeof getSupabaseProfiles;
  getReports: typeof getSupabaseReports;
  getMutedProfiles: typeof getSupabaseMutedProfiles;
  getTopics: typeof getSupabaseTopics;
  getBoards: typeof getSupabaseBoardPosts;
  getPollVotes: typeof getSupabasePollVotes;
  isRoomOpen: (schoolName: string) => Promise<boolean>;
}

const defaultDependencies: RoomStateHandlerDependencies = {
  environment: process.env,
  validateSession: validateSupabaseSession,
  getProfiles: getSupabaseProfiles,
  getReports: getSupabaseReports,
  getMutedProfiles: getSupabaseMutedProfiles,
  getTopics: getSupabaseTopics,
  getBoards: getSupabaseBoardPosts,
  getPollVotes: getSupabasePollVotes,
  isRoomOpen: (schoolName) => isRoomOpenFor(
    schoolName,
    getRoomOverride,
    () => process.env.ALWAYS_OPEN === "true" || isWithinRoomHours()
  )
};

function authorizationToken(headers: StateRequest["headers"]): string | undefined {
  const authorization = Object.entries(headers)
    .find(([name]) => name.toLowerCase() === "authorization")?.[1];
  const value = Array.isArray(authorization) ? authorization[0] : authorization;
  return value?.match(/^Bearer\s+(.+)$/iu)?.[1];
}

function createRoomState(
  user: User,
  profiles: User[],
  reports: Report[],
  mutedProfiles: Array<{ userId: string; mutedUntil: number }>,
  topics: Array<{ id: string; current_topic: string | null; topic_updated_at: string | null }>,
  open: boolean,
  alwaysOpen: boolean,
  contactUrl: string,
  boards: RoomState["boards"],
  pollVotes: Awaited<ReturnType<typeof getSupabasePollVotes>>
): RoomState {
  const topicById = new Map(topics.map((topic) => [topic.id, topic]));
  const mutedUntilById = new Map(mutedProfiles.map((mute) => [mute.userId, mute.mutedUntil]));
  const votesByTable = new Map<string, typeof pollVotes>();
  for (const vote of pollVotes) votesByTable.set(vote.table_id, [...(votesByTable.get(vote.table_id) || []), vote]);
  return {
    currentUser: user,
    open,
    alwaysOpen,
    closedByAdmin: false,
    message: "千葉の間",
    tables: tables.map((table) => {
      const persistedTopic = topicById.get(table.id);
      return {
        id: table.id,
        name: table.name,
        x: table.x,
        y: table.y,
        currentTopic: persistedTopic?.current_topic ?? table.currentTopic,
        poll: {
          question: table.poll.question,
          options: table.poll.options,
          votes: [
            (votesByTable.get(table.id) || []).filter((vote) => vote.choice === 0).length,
            (votesByTable.get(table.id) || []).filter((vote) => vote.choice === 1).length
          ],
          voted: (votesByTable.get(table.id) || []).find((vote) => vote.user_id === user.id)?.choice
        }
      };
    }),
    boards,
    reports: user.role === "member" ? [] : reports,
    mutedUsers: user.role === "admin" ? profiles.flatMap((profile) => {
      const mutedUntil = mutedUntilById.get(profile.id);
      return mutedUntil && mutedUntil > Date.now()
        ? [{ id: profile.id, nickname: profile.nickname, mutedUntil: new Date(mutedUntil).toISOString() }]
        : [];
    }) : [],
    members: profiles.map(({ id, schoolName, bandName, part, tagline, activityArea, officialInstagram, officialX, officialYouTube }) => ({
      id, schoolName, bandName, part, tagline, activityArea, officialInstagram, officialX, officialYouTube
    })),
    usersOnline: 0,
    contactUrl
  };
}

export async function roomStateHandler(
  request: StateRequest,
  response: StateResponse,
  overrides: Partial<RoomStateHandlerDependencies> = {}
): Promise<void> {
  const dependencies = { ...defaultDependencies, ...overrides };
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    response.status(405).json({ error: "GETで取得してください。" });
    return;
  }
  const token = authorizationToken(request.headers);
  if (!token) {
    response.status(401).json({ error: "もう一度招待認証してください。" });
    return;
  }
  try {
    const user = await dependencies.validateSession(hash(token));
    if (!user) {
      response.status(401).json({ error: "もう一度招待認証してください。" });
      return;
    }
    const [profiles, reports, mutedProfiles, topics, open, boards, pollVotes] = await Promise.all([
      dependencies.getProfiles(),
      user.role === "member" ? Promise.resolve([]) : dependencies.getReports(),
      user.role === "admin" ? dependencies.getMutedProfiles() : Promise.resolve([]),
      dependencies.getTopics(),
      dependencies.isRoomOpen(user.schoolName),
      dependencies.getBoards(),
      dependencies.getPollVotes()
    ]);
    response.status(200).json(createRoomState(
      user,
      profiles,
      reports,
      mutedProfiles,
      topics,
      open,
      dependencies.environment.ALWAYS_OPEN === "true",
      dependencies.environment.OFFICIAL_CONTACT_URL || "",
      boards,
      pollVotes
    ));
  } catch (error) {
    console.error("Vercel room state load failed", error);
    response.status(503).json({ error: "部屋の状態を取得できません。" });
  }
}

export default roomStateHandler;