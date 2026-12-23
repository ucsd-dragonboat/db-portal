// Snapshots each car's real route distance/duration into carpool_trips when a
// carpool is saved or published — the Statistics page's driving stats only ever read
// these rows, never call a routing service themselves (lib/routing.ts — free,
// rate-limited servers).
// Runs in the background via after() so publishing doesn't wait on routing.
//
// Every car whose driver is a team member counts as a drive, passengers or not.
// When there's nothing to measure (the day has no location, or the driver no
// address) the drive is still recorded, with 0 distance and 0 minutes.

import {
  carRoutePoints,
  upgradeCarpoolData,
  type Car,
  type CarpoolDataV2,
  type Destination,
  type Rider,
} from "@db/carpool";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Profile, Rsvp } from "@/lib/database.types";
import { riderFromRsvp } from "@/lib/riders";
import { routeDrive } from "@/lib/routing";

type Admin = ReturnType<typeof createAdminClient>;
type Direction = "going" | "back";
type Row = { org_id: string; event_id: string; carpool_id: string; direction: Direction; driver_id: string; passenger_ids: string[]; distance_km: number; duration_min: number };

/** The day's destination (null when it has no coordinates) and everyone with an RSVP as riders. */
async function loadDay(admin: Admin, orgId: string, eventId: string) {
  const [{ data: event }, { data: rs }, { data: pickups }] = await Promise.all([
    admin.from("events").select("*").eq("id", eventId).maybeSingle(),
    admin.from("rsvps").select("*, profile:profiles!user_id(*)").eq("event_id", eventId),
    admin.from("pickup_locations").select("*").eq("org_id", orgId),
  ]);
  const destination: Destination | null = event && event.location_lat != null && event.location_lon != null
    ? { lat: event.location_lat, lon: event.location_lon, label: event.location_name ?? event.title } : null;
  const pickupBy = new Map((pickups ?? []).map((p) => [p.id, p]));
  const riders: Record<string, Rider> = {};
  for (const r of (rs ?? []) as (Rsvp & { profile: Profile | null })[]) {
    const out = riderFromRsvp(r, pickupBy);
    if (out) riders[out.rider.id] = out.rider;
  }
  return { destination, riders };
}

/** Every car in the layout driven by a team member (write-in guests have no profile to count for). */
function carsOf(data: CarpoolDataV2, riders: Record<string, Rider>): { direction: Direction; car: Car; passengerIds: string[] }[] {
  return (["going", "back"] as const).flatMap((direction) =>
    [...data[direction].onCampus, ...data[direction].offCampus]
      .filter((car) => riders[car.driverId])
      .map((car) => ({ direction, car, passengerIds: car.passengerIds.filter((id) => riders[id]) })));
}

/** One car's trip row. "failed" = a route was measurable but no routing provider answered. */
async function tripRow(orgId: string, eventId: string, carpoolId: string, direction: Direction, car: Car, passengerIds: string[],
  riders: Record<string, Rider>, destination: Destination | null): Promise<Row | "failed"> {
  const base = { org_id: orgId, event_id: eventId, carpool_id: carpoolId, direction, driver_id: car.driverId, passenger_ids: passengerIds };
  const points = destination ? carRoutePoints({ ...car, passengerIds }, riders, destination, direction === "going" ? "pickup" : "dropoff") : [];
  if (points.length < 2) return { ...base, distance_km: 0, duration_min: 0 }; // nothing to measure: still a drive
  const route = await routeDrive(points, orgId);
  return route ? { ...base, distance_km: route.distanceKm, duration_min: route.durationMin } : "failed";
}

/** Replaces one layout's trips — other layouts on the same day keep theirs. */
export async function recordCarpoolTrips(orgId: string, eventId: string, carpoolId: string, data: CarpoolDataV2): Promise<void> {
  const admin = createAdminClient();
  const [{ destination, riders }, { data: before }] = await Promise.all([
    loadDay(admin, orgId, eventId),
    admin.from("carpool_trips").select("direction, driver_id, passenger_ids, distance_km, duration_min").eq("carpool_id", carpoolId),
  ]);
  // A car whose driver and passengers haven't changed since the last save keeps its
  // measured route — saving often doesn't re-hit the routing servers.
  const key = (direction: string, driverId: string, passengerIds: string[]) => `${direction}|${driverId}|${[...passengerIds].sort().join(",")}`;
  const known = new Map((before ?? []).filter((t) => t.distance_km > 0 || t.duration_min > 0)
    .map((t) => [key(t.direction, t.driver_id, t.passenger_ids), t]));
  const rows: Row[] = [];
  let routed = 0, failed = 0;
  for (const { direction, car, passengerIds } of carsOf(data, riders)) {
    const prev = destination ? known.get(key(direction, car.driverId, passengerIds)) : undefined;
    const row: Row | "failed" = prev
      ? { org_id: orgId, event_id: eventId, carpool_id: carpoolId, direction, driver_id: car.driverId, passenger_ids: passengerIds, distance_km: prev.distance_km, duration_min: prev.duration_min }
      : await tripRow(orgId, eventId, carpoolId, direction, car, passengerIds, riders, destination);
    if (row === "failed") { failed++; continue; } // no trip row for this car this publish
    if (row.distance_km > 0 || row.duration_min > 0) routed++;
    rows.push(row);
  }

  // If every car we tried to route failed, routing is down rather than the carpool
  // being empty — leave the stored trips alone. Replacing them would wipe this
  // event's mileage for good.
  if (failed > 0 && routed === 0) return;

  await admin.from("carpool_trips").delete().eq("carpool_id", carpoolId);
  if (rows.length) await admin.from("carpool_trips").insert(rows);
}

/** Adds the drives missing from every published layout on the team (e.g. empty cars and
 * days with no location, which weren't counted before). Trips already recorded keep
 * their distances; only the missing cars are routed. Safe to run again. */
export async function backfillCarpoolTrips(orgId: string): Promise<{ added: number; failed: number }> {
  const admin = createAdminClient();
  const { data: layouts, error } = await admin.from("carpools").select("id, event_id, data").eq("org_id", orgId).eq("published", true);
  if (error) throw new Error(error.message);
  let added = 0, failed = 0;
  for (const l of layouts ?? []) {
    const { data: existing } = await admin.from("carpool_trips").select("direction, driver_id").eq("carpool_id", l.id);
    const have = new Set((existing ?? []).map((t) => `${t.direction}:${t.driver_id}`));
    const data = upgradeCarpoolData(l.data, {});
    const { destination, riders } = await loadDay(admin, orgId, l.event_id);
    const rows: Row[] = [];
    for (const { direction, car, passengerIds } of carsOf(data, riders)) {
      if (have.has(`${direction}:${car.driverId}`)) continue;
      const row = await tripRow(orgId, l.event_id, l.id, direction, car, passengerIds, riders, destination);
      if (row === "failed") failed++;
      else rows.push(row);
    }
    if (rows.length) {
      const { error: insErr } = await admin.from("carpool_trips").insert(rows);
      if (insErr) throw new Error(insErr.message);
      added += rows.length;
    }
  }
  return { added, failed };
}
