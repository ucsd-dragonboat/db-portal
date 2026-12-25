import { computeDriverStats, computePairStats, drivesByEvent, type Trip } from "@db/carpool";
import { requireOrg } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import type { CarpoolTrip, Membership, Profile } from "@/lib/database.types";
import { PairsView } from "./forms";
import { DriverSheet, GasFundPanel, GeneralSheet, RecountDrives, type StatRow } from "./stats-sheet";
import StatTabs, { STAT_TABS, type StatTab } from "./tabs";

// Recount routes every drive missing from past carpools (free servers, ~1/s).
export const maxDuration = 60;

export default async function StatisticsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab: rawTab } = await searchParams;
  const tab: StatTab = STAT_TABS.find((t) => t.key === rawTab)?.key ?? "general";
  const { org, isAdmin, userId } = await requireOrg();
  const supabase = await createClient();

  // Attendance is counted in Postgres (migration 0027) rather than by pulling every
  // RSVP row down: the old `.in("event_id", <every event id>)` both overflowed the
  // request URL once an org had a few hundred events and shipped one row per RSVP.
  const [{ data: members }, { data: trips }, { data: counts }] = await Promise.all([
    supabase.from("memberships").select("*, profile:profiles(*)").eq("org_id", org.id),
    // Each trip's day and its event's name, for the Times Drove breakdown.
    supabase.from("carpool_trips").select("*, event:events(title, starts_at, driver_stats, group:event_groups(name))").eq("org_id", org.id),
    tab === "general" ? supabase.rpc("attendance_counts", { org: org.id }) : Promise.resolve({ data: [] as { user_id: string; n: number }[] }),
  ]);
  const roster = ((members ?? []) as (Membership & { profile: Profile })[]).sort((a, b) => a.profile.full_name.localeCompare(b.profile.full_name));

  const attendanceYes: Record<string, number> = {};
  for (const r of counts ?? []) attendanceYes[r.user_id] = Number(r.n);

  const carpoolTrips: Trip[] = ((trips ?? []) as CarpoolTrip[]).map((t) => ({
    driverId: t.driver_id, passengerIds: t.passenger_ids, distanceKm: t.distance_km, durationMin: t.duration_min,
  }));

  // Times Drove ⓘ: drives per event — an event group's days merge into one line under
  // the group's name ("Time Trials (2)"); a day without a group uses its own title.
  type TripEvent = { title: string; starts_at: string; driver_stats: boolean; group: { name: string } | null } | null;
  const eventOf = new Map(((trips ?? []) as (CarpoolTrip & { event: TripEvent })[]).map((t) => [t.event_id, t.event]));
  // Driving totals leave out days switched off in their settings; who-rode-with-whom doesn't.
  const countedTrips = ((trips ?? []) as (CarpoolTrip & { event: TripEvent })[]).filter((t) => t.event?.driver_stats !== false).map((t) => ({
    eventId: t.event_id, driverId: t.driver_id, passengerIds: t.passenger_ids, distanceKm: t.distance_km, durationMin: t.duration_min,
  }));
  const driverStats = computeDriverStats(countedTrips);
  const perEvent = drivesByEvent(countedTrips);
  const drivesBreakdown = (userId: string, adjustment: number): { label: string; count: number }[] => {
    const byName = new Map<string, { count: number; latest: string }>();
    for (const [eventId, count] of Object.entries(perEvent[userId] ?? {})) {
      const ev = eventOf.get(eventId);
      const label = ev?.group?.name ?? ev?.title ?? "Deleted event";
      const cur = byName.get(label) ?? { count: 0, latest: "" };
      byName.set(label, { count: cur.count + count, latest: ev?.starts_at && ev.starts_at > cur.latest ? ev.starts_at : cur.latest });
    }
    const items = [...byName.entries()].sort((a, b) => b[1].latest.localeCompare(a[1].latest)).map(([label, v]) => ({ label, count: v.count }));
    return adjustment ? [...items, { label: "Manual adjustment", count: adjustment }] : items;
  };

  // Shown = computed + the admin's correction (migrations 0025, 0043).
  const rows: StatRow[] = roster.map(({ user_id: id, profile: p }) => {
    const d = driverStats[id];
    return {
      id, name: p.full_name || p.email, isSelf: id === userId,
      attendance: (attendanceYes[id] ?? 0) + p.attendance_adjustment,
      drives: (d?.timesDriven ?? 0) + (p.drives_adjustment ?? 0),
      // In km: carpool_trips.distance_km (stats.ts calls it milesDriven) + the correction.
      km: Math.round(((d?.milesDriven ?? 0) + Number(p.miles_adjustment ?? 0)) * 1000) / 1000,
      minutes: Math.round((d?.minutesDriven ?? 0) + Number(p.minutes_adjustment ?? 0)),
      breakdown: drivesBreakdown(id, p.drives_adjustment ?? 0),
    };
  });
  const names = Object.fromEntries(roster.map((m) => [m.user_id, m.profile.full_name || m.profile.email]));

  const about: Record<StatTab, string> = {
    general: "Attendance and driving totals for the whole team. Every driver in a published carpool counts, each way, passengers or not; days without a location add 0 distance.",
    drivers: "Everyone who has driven. The grey amounts are each driver’s estimated share of the gas fund — their part of the team’s times drove, and of its distance drove.",
    social: "Who has ridden in the same car, and how often.",
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-normal">Statistics</h1>
        <p className="text-sm" style={{ color: "var(--g-grey-600)" }}>
          {about[tab]}{isAdmin && tab !== "social" && " Double-click any total to correct it — later carpools keep adding to it."}
        </p>
      </div>
      <StatTabs active={tab} />

      {tab === "general" && <GeneralSheet rows={rows} orgId={org.id} isAdmin={isAdmin} />}
      {tab === "drivers" && (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <div className="min-w-0 space-y-2">{isAdmin && <RecountDrives />}<DriverSheet rows={rows.filter((r) => r.drives > 0 || r.km > 0)} orgId={org.id} isAdmin={isAdmin} fund={org.gas_fund ?? null} /></div>
          <GasFundPanel fund={org.gas_fund ?? null} note={org.gas_fund_note ?? null} isAdmin={isAdmin} />
        </div>
      )}
      {tab === "social" && <PairsView pairs={computePairStats(carpoolTrips)} names={names} />}
    </div>
  );
}
