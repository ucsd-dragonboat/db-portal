"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import type { Destination, OsrmRoute } from "@db/carpool";
import Icon from "@/components/icon";
import type { TripLeg, TripStop } from "@/lib/driver-trip";
import { driverRoute } from "./actions";

const RouteMap = dynamic(() => import("@/components/route-map"), { ssr: false, loading: () => <div className="h-[360px] animate-pulse rounded bg-slate-100" /> });

type Leg = TripLeg & { mapsUrl: string | null };
const COLOR = { going: "#1a73e8", back: "#e8710a" };

function LegCard({ leg, driver, destination, eventId, carpoolId }: { leg: Leg; driver: TripStop; destination: Destination | null; eventId: string; carpoolId: string }) {
  // undefined = still loading; null = no route (no day location, or no server answered).
  const [route, setRoute] = useState<OsrmRoute | null | undefined>(destination ? undefined : null);
  useEffect(() => {
    if (!destination) return;
    let live = true;
    driverRoute(eventId, carpoolId, driver.id, leg.dir).then((r) => { if (live) setRoute(r); }, () => { if (live) setRoute(null); });
    return () => { live = false; };
  }, [eventId, carpoolId, driver.id, leg.dir, destination]);

  const names = new Map(leg.stops.map((s) => [s.id, s.name]));
  const labels = leg.points.map((p) => p.who === "destination" ? destination?.label ?? "Destination"
    : p.who === driver.id ? `${driver.name} (${leg.dir === "going" ? "start" : "home"})`
    : `${leg.stops.findIndex((s) => s.id === p.who) + 1}. ${names.get(p.who) ?? "?"}`);
  const mapCar = { id: leg.dir, color: COLOR[leg.dir], label: driver.name, points: leg.points, route: route ?? null, pointLabels: labels };

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="font-semibold">{leg.dir === "going" ? "GOING ➡️" : "BACK ⬅️"}</h2>
        <span className="text-sm text-slate-600">
          {route === undefined ? "Finding a route…" : route ? `${Math.round(route.durationMin)} min · ${route.distanceKm.toFixed(1)} km (${(route.distanceKm * 0.621371).toFixed(1)} mi)` : destination ? "Route unavailable right now" : ""}
        </span>
        {leg.mapsUrl && <a href={leg.mapsUrl} target="_blank" rel="noopener noreferrer" className="btn-primary ml-auto py-1 text-sm">Open in Google Maps</a>}
      </div>
      {leg.comment && <p className="text-sm italic text-slate-600">“{leg.comment}”</p>}
      <ol className="space-y-2">
        {leg.dir === "back" && destination && <li className="text-sm text-slate-500"><Icon name="pin" /> Leave from {destination.label}</li>}
        {leg.stops.map((s, i) => (
          <li key={s.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 border-t pt-2 first:border-t-0 first:pt-0">
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-medium text-white" style={{ background: COLOR[leg.dir] }}>{i + 1}</span>
            <div className="min-w-0 flex-1">
              <div className="font-medium">{s.name}</div>
              <div className="text-sm text-slate-600">{s.pickup || <span className="text-slate-400">no address given</span>}{!s.location && <span className="ml-2 text-xs" style={{ color: "var(--g-red, #d93025)" }}>not on the map</span>}</div>
            </div>
            {s.phone && (
              <div className="flex gap-2 text-sm">
                <a href={`tel:${s.phone.replace(/[^\d+]/g, "")}`} className="btn-secondary py-0.5"><Icon name="phone" /> Call</a>
                <a href={`sms:${s.phone.replace(/[^\d+]/g, "")}`} className="btn-secondary py-0.5">Text</a>
              </div>
            )}
          </li>
        ))}
        {!leg.stops.length && <li className="text-sm text-slate-500">No passengers.</li>}
        {leg.dir === "going" && destination && <li className="text-sm text-slate-500"><Icon name="pin" /> Then to {destination.label}</li>}
      </ol>
      {leg.points.length > 0 && <div className="h-[360px] overflow-hidden rounded"><RouteMap destination={destination} cars={[mapCar]} className="min-h-[360px]" /></div>}
    </section>
  );
}

export default function DriverView({ eventId, carpoolId, driver, destination, legs }: { eventId: string; carpoolId: string; driver: TripStop; destination: Destination | null; legs: Leg[] }) {
  return <>{legs.map((l) => <LegCard key={l.dir} leg={l} driver={driver} destination={destination} eventId={eventId} carpoolId={carpoolId} />)}</>;
}
