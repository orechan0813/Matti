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