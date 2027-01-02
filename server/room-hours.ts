export function isWithinRoomHours(date = new Date()): boolean {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Tokyo",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const minute = Number(values.hour) * 60 + Number(values.minute);
  return (values.weekday === "Wed" || values.weekday === "Sat")
    && minute >= 20 * 60 + 30 && minute < 21 * 60 + 30;
}

export interface RoomOverride {
  action: "open" | "close";
  expiresAt: string;
  startsAt?: string;
}

export type RoomOverrideLookup = (target: string) => Promise<RoomOverride | null>;

export function getEffectiveRoomOverride(
  schoolName: string,
  overrides: ReadonlyMap<string, RoomOverride>,
  now = new Date()
): RoomOverride | null {
  for (const target of [`school:${schoolName}`, "all"]) {
    const override = overrides.get(target);
    if (override && Date.parse(override.expiresAt) > now.getTime()) return override;
  }
  return null;
}

export async function isRoomOpenFor(
  schoolName: string,
  lookup: RoomOverrideLookup,
  fallbackOpen: () => boolean,
  now = new Date()
): Promise<boolean> {
  const overrides = new Map<string, RoomOverride>();
  const [schoolOverride, globalOverride] = await Promise.all([
    lookup(`school:${schoolName}`),
    lookup("all")
  ]);
  if (schoolOverride) overrides.set(`school:${schoolName}`, schoolOverride);
  if (globalOverride) overrides.set("all", globalOverride);
  const override = getEffectiveRoomOverride(schoolName, overrides, now);
  return override ? override.action === "open" : fallbackOpen();
}

export function createRoomOverrideCache(lookup: RoomOverrideLookup, ttlMs = 1_000): {
  get: RoomOverrideLookup;
  clear: (target?: string) => void;
} {
  const cache = new Map<string, { expiresAt: number; value: RoomOverride | null }>();
  const inFlight = new Map<string, Promise<RoomOverride | null>>();
  return {
    async get(target) {
      const cached = cache.get(target);
      if (cached && cached.expiresAt > Date.now()) return cached.value;
      const pending = inFlight.get(target);
      if (pending) return pending;
      const request = lookup(target).then((value) => {
        cache.set(target, { expiresAt: Date.now() + ttlMs, value });
        return value;
      }).finally(() => inFlight.delete(target));
      inFlight.set(target, request);
      return request;
    },
    clear(target) {
      if (target) cache.delete(target);
      else cache.clear();
    }
  };
}