import { parseClock, withLeaveTimes, type CarpoolDataV2, type LeaveTiming } from "@db/carpool";
import type { Event, Rsvp } from "@/lib/database.types";
import { TEAM_TZ } from "@/lib/format";

/** A "leave as early as possible" day's times for the optimizer, in minutes after local
 * midnight; null on ordinary days. The day's start is the earliest useful arrival. */
export function leaveTiming(event: Pick<Event, "leave_asap" | "starts_at" | "arrive_by">, earliest: Record<string, number>): LeaveTiming | null {
  if (!event.leave_asap) return null;
  const from = parseClock(new Date(event.starts_at).toLocaleTimeString("en-GB", { timeZone: TEAM_TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }));
  const by = from != null && event.arrive_by ? from + (Date.parse(event.arrive_by) - Date.parse(event.starts_at)) / 60000 : null;
  return { earliest, arriveFrom: from, arriveBy: by };
}

/** A published layout as members see it: on "leave as early as possible" days each GOING
 * car's note starts with its leave time. */
export function shownLayout(data: CarpoolDataV2, event: Pick<Event, "id" | "leave_asap">, rsvps: Pick<Rsvp, "event_id" | "user_id" | "earliest_leave">[]): CarpoolDataV2 {
  if (!event.leave_asap) return data;
  return withLeaveTimes(data, Object.fromEntries(rsvps.flatMap((r) => {
    const t = r.event_id === event.id ? parseClock(r.earliest_leave) : null;
    return t == null ? [] : [[r.user_id, t]];
  })));
}
