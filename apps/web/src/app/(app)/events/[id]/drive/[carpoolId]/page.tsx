import Link from "next/link";
import { notFound } from "next/navigation";
import { googleMapsDirUrl } from "@db/carpool";
import Icon from "@/components/icon";
import LocalTime from "@/components/local-time";
import { requireOrg } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { loadDriverTrip } from "@/lib/driver-trip";
import DriverView from "./driver-view";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const metadata = { title: "My car" };

/** A driver's own page for a published layout: who they're picking up, in suggested
 * order, with addresses, phones, a map and directions. Only that driver and admins. */
export default async function DrivePage({ params, searchParams }: { params: Promise<{ id: string; carpoolId: string }>; searchParams: Promise<{ driver?: string }> }) {
  const [{ id, carpoolId }, sp] = await Promise.all([params, searchParams]);
  const { org, userId, isAdmin } = await requireOrg();
  const driverId = sp.driver && UUID.test(sp.driver) ? sp.driver : userId;
  const back = <Link href={`/events/${id}`} className="text-xs hover:underline" style={{ color: "var(--g-blue)" }}>← back to the day</Link>;

  if (driverId !== userId && !isAdmin) {
    return <div className="max-w-xl space-y-3">{back}<p className="card text-sm text-slate-600">This page is for the car’s driver. If you’re driving, open the link from your own account.</p></div>;
  }
  const trip = await loadDriverTrip(await createClient(), org.id, id, carpoolId, driverId);
  if (!trip) notFound();
  const mine = driverId === userId;

  return (
    <div className="max-w-4xl space-y-4">
      {back}
      <div>
        <h1 className="text-2xl font-normal"><Icon name="car" /> {mine ? "Your car" : `${trip.driver.name}’s car`}</h1>
        <p className="text-slate-600">{trip.event.title} · <LocalTime iso={trip.event.startsAt} />{trip.layoutName && trip.layoutName !== "Carpool" ? ` · ${trip.layoutName}` : ""}</p>
        {trip.event.locationName && <p className="text-slate-600"><Icon name="pin" /> {trip.event.locationName}</p>}
        {!mine && <p className="mt-1 text-xs text-slate-500">You’re seeing this as an admin.</p>}
      </div>
      {!trip.legs.length
        ? <p className="card text-sm text-slate-600">{mine ? "You’re" : `${trip.driver.name} is`} not driving in this layout.</p>
        : <DriverView eventId={id} carpoolId={carpoolId} driver={trip.driver} destination={trip.destination}
            legs={trip.legs.map((l) => ({ ...l, mapsUrl: googleMapsDirUrl(l.points) }))} />}
      {!trip.destination && !!trip.legs.length && <p className="text-xs text-slate-500">No location is set for this day, so there’s no suggested route — the stops are in seat order.</p>}
    </div>
  );
}
