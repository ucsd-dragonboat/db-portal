// The driver page: one driver's car(s) in a published layout — who they're picking up,
// in suggested order, where, and how to reach them. Only the driver and admins load it.

import { driverLegs, layoutRiders, upgradeCarpoolData, type Destination, type LatLon, type LegPoint } from "@db/carpool";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { loadDayRiders } from "@/lib/day-riders";

export const driverPagePath = (eventId: string, carpoolId: string, driverId: string) =>
  `/events/${eventId}/drive/${carpoolId}?driver=${driverId}`;

export type TripStop = { id: string; name: string; pickup: string; phone: string | null; location: LatLon | null };
export type TripLeg = { dir: "going" | "back"; comment: string | null; stops: TripStop[]; points: LegPoint[] };
export type DriverTrip = {
  layoutName: string;
  event: { id: string; title: string; startsAt: string; locationName: string | null };
  destination: Destination | null;
  driver: TripStop;
  legs: TripLeg[];
};

/** null when the layout isn't published on this day (or isn't this team's). A driver
 * with no car in the layout gets an empty `legs`. */
export async function loadDriverTrip(supabase: SupabaseClient<Database>, orgId: string, eventId: string, carpoolId: string, driverId: string): Promise<DriverTrip | null> {
  const [{ data: cp }, { data: ev }, day] = await Promise.all([
    supabase.from("carpools").select("name, data").eq("id", carpoolId).eq("event_id", eventId).eq("org_id", orgId).eq("published", true).maybeSingle(),
    supabase.from("events").select("id, title, starts_at, location_name, location_lat, location_lon").eq("id", eventId).eq("org_id", orgId).maybeSingle(),
    loadDayRiders(supabase, orgId, eventId),
  ]);
  if (!cp || !ev) return null;
  const names = Object.fromEntries(Object.values(day.riders).map((r) => [r.id, r.name]));
  const data = upgradeCarpoolData(cp.data, names);
  const riders = layoutRiders(day.riders, data);
  const destination: Destination | null = ev.location_lat != null && ev.location_lon != null
    ? { lat: ev.location_lat, lon: ev.location_lon, label: ev.location_name ?? ev.title } : null;
  const stop = (id: string): TripStop => ({
    id,
    name: riders[id]?.name ?? names[id] ?? "?",
    pickup: data.origins?.[id]?.text ?? day.pickupText[id] ?? "",
    phone: day.phone[id] ?? null,
    location: riders[id]?.location ?? null,
  });
  return {
    layoutName: cp.name,
    event: { id: ev.id, title: ev.title, startsAt: ev.starts_at, locationName: ev.location_name },
    destination,
    driver: stop(driverId),
    legs: driverLegs(data, driverId, riders, destination).map((l) => ({
      dir: l.dir, comment: l.car.comment?.trim() || null, stops: l.car.passengerIds.map(stop), points: l.points,
    })),
  };
}
