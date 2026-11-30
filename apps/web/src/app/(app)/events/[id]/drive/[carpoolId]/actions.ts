"use server";

import { unstable_cache } from "next/cache";
import type { OsrmRoute } from "@db/carpool";
import { requireOrg } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { loadDriverTrip } from "@/lib/driver-trip";
import { routeDrive } from "@/lib/routing";

/** The same drive through the same points, reused for a day — drivers reopen this page,
 * and the routing servers are free and rate-limited. A failed lookup throws, so it
 * isn't cached and the next open tries again. */
const cachedRoute = unstable_cache(
  async (key: string, orgId: string) => {
    const points = key.split("|").map((p) => { const [lat, lon] = p.split(",").map(Number); return { lat, lon }; });
    const r = await routeDrive(points, orgId);
    if (!r) throw new Error("no_route");
    return r;
  },
  ["driver-route"],
  { revalidate: 86400 },
);

/** The suggested route for one direction of a driver's car. The points are rebuilt
 * here from the published layout — never taken from the browser. */
export async function driverRoute(eventId: string, carpoolId: string, driverId: string, dir: "going" | "back"): Promise<OsrmRoute | null> {
  const { org, userId, isAdmin } = await requireOrg();
  if (driverId !== userId && !isAdmin) return null;
  const trip = await loadDriverTrip(await createClient(), org.id, eventId, carpoolId, driverId);
  const leg = trip?.destination ? trip.legs.find((l) => l.dir === dir) : undefined;
  if (!leg || leg.points.length < 2) return null;
  const key = leg.points.slice(0, 50).map((p) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`).join("|");
  try { return await cachedRoute(key, org.id); } catch { return null; }
}
