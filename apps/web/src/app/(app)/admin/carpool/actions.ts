"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { headers } from "next/headers";
import {
  DEFAULT_MAX_STOPS,
  guestMatchText, guestRiders, layoutMembers, layoutRiders, locationKey, movedRiders, optimizeCarpool, ridersIn, seatSnapshot, splitByCampus, upgradeCarpoolData,
  type CarpoolDataV2, type CostMatrix, type GuestCol, type DirSet, type LatLon, type Rider,
} from "@db/carpool";
import { requireAdmin } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { recordCarpoolTrips } from "@/lib/carpool-trips";
import { writeCarpoolTab, type SheetWrite } from "@/lib/carpool-sheet";
import { getAccessToken, getSheetTabs, parseSheetUrl, SheetApiError } from "@/lib/google-sheets";
import { createAdminClient } from "@/lib/supabase/admin";
import { driveMatrixWithSource, routeDrive } from "@/lib/routing";
import { leaveTiming } from "@/lib/leave-timing";
import { loadDayRiders } from "@/lib/day-riders";
import { startRun, updateRun } from "@/lib/carpool-runs";
import type { Json, Profile, RideChoice } from "@/lib/database.types";
import { attachPickupCoords } from "@/lib/geocode";
import { syncSheetsForEvent } from "@/lib/sheet-sync";

type Supabase = Awaited<ReturnType<typeof createClient>>;

async function revalidateDay(supabase: Supabase, eventId: string) {
  const { data: ev } = await supabase.from("events").select("group_id").eq("id", eventId).maybeSingle();
  revalidatePath("/admin/carpool");
  revalidatePath(`/events/${eventId}`);
  if (ev?.group_id) revalidatePath(`/groups/${ev.group_id}`);
  revalidatePath("/statistics");
}

/** Save one layout. `carpoolId` null creates it. A rider can only be in one layout
 * per day, so the save is refused if this layout claims someone a sibling already has.
 * Publishing with `sheetGrid` (the Copy for Sheets grid) also writes the layout's tab in the
 * team's carpool sheet, when one is linked; `sheet` reports how that went. */
export async function saveCarpool(carpoolId: string | null, eventId: string, name: string, data: CarpoolDataV2, published: boolean, sheetGrid?: unknown): Promise<{ ok: true; id: string; sheet?: SheetWrite | null } | { error: string }> {
  const { org } = await requireAdmin();
  const supabase = await createClient();
  // Normalize-as-validation: whatever the client sent becomes a well-formed v2 sheet.
  const clean = upgradeCarpoolData(data, {});
  const label = name.trim() || "Carpool";
  // Remember where everyone placed is right now, so a later address change shows up
  // in the builder as "moved since this was built".
  clean.seatedAt = { ...clean.seatedAt, ...seatSnapshot(clean, layoutRiders((await loadDayRiders(supabase, org.id, eventId)).riders, clean)) };

  const { data: siblings, error: sibErr } = await supabase.from("carpools").select("id, name, data, sort_order").eq("event_id", eventId).eq("org_id", org.id);
  if (sibErr) return { error: sibErr.message.includes("sort_order") ? "Run migration 0030_carpool_layouts.sql first" : sibErr.message };
  const mine = layoutMembers(clean);
  const clashes: { userId: string; layout: string }[] = [];
  for (const s of siblings ?? []) {
    if (s.id === carpoolId) continue;
    for (const id of layoutMembers(upgradeCarpoolData(s.data, {}))) if (mine.has(id)) clashes.push({ userId: id, layout: s.name });
  }
  if (clashes.length) {
    const { data: people } = await supabase.from("profiles").select("id, full_name, email").in("id", clashes.map((c) => c.userId));
    const nameOf = new Map((people ?? []).map((p) => [p.id, p.full_name || p.email]));
    return { error: `Already in another layout: ${clashes.map((c) => `${nameOf.get(c.userId) ?? "someone"} (“${c.layout}”)`).join(", ")}. Remove them there first.` };
  }

  let id = carpoolId;
  if (id) {
    const { error } = await supabase.from("carpools").update({ name: label, data: clean as unknown as Json, published }).eq("id", id).eq("org_id", org.id);
    if (error) return { error: error.message };
  } else {
    const sort_order = Math.max(-1, ...(siblings ?? []).map((s) => s.sort_order)) + 1;
    const { data: row, error } = await supabase.from("carpools")
      .insert({ org_id: org.id, event_id: eventId, name: label, sort_order, data: clean as unknown as Json, published }).select("id").single();
    if (error || !row) return { error: error?.message ?? "Couldn't create the layout." };
    id = row.id;
  }
  // Snapshot the layout's drives (and real route distances) for the Statistics page on
  // every Save or Publish, so the counts follow the latest layout. Runs after the
  // response — it calls rate-limited routing servers (see lib/routing.ts).
  const savedId = id;
  after(() => recordCarpoolTrips(org.id, eventId, savedId, clean));
  // Demo sandboxes never link Google, so there's no sheet to write.
  const h = await headers();
  const sheet = published && sheetGrid && !org.is_demo ? await writeCarpoolTab(org.id, savedId, sheetGrid, `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host")}`) : undefined;
  await revalidateDay(supabase, eventId);
  return { ok: true, id: savedId, sheet };
}

/** "+ New layout" on a day: an empty, unpublished layout, opened straight away. */
export async function createCarpoolLayout(fd: FormData) {
  const { org } = await requireAdmin();
  const supabase = await createClient();
  const eventId = String(fd.get("event_id"));
  const { data: siblings } = await supabase.from("carpools").select("sort_order").eq("event_id", eventId).eq("org_id", org.id);
  const n = siblings?.length ?? 0;
  const { data: row, error } = await supabase.from("carpools").insert({
    org_id: org.id, event_id: eventId, name: n ? `Carpool ${n + 1}` : "Carpool",
    sort_order: Math.max(-1, ...(siblings ?? []).map((s) => s.sort_order)) + 1,
    data: upgradeCarpoolData({ v: 2 }, {}) as unknown as Json, published: false,
  }).select("id").single();
  if (error || !row) throw new Error(error?.message.includes("sort_order") ? "Run migration 0030_carpool_layouts.sql first" : error?.message ?? "Couldn't create the layout.");
  await revalidateDay(supabase, eventId);
  redirect(`/admin/carpool?event=${eventId}&carpool=${row.id}`);
}

/** Delete one layout (its published mileage goes with it via the cascade). */
export async function deleteCarpoolLayout(fd: FormData) {
  const { org } = await requireAdmin();
  const supabase = await createClient();
  const id = String(fd.get("id"));
  const { data: row } = await supabase.from("carpools").select("event_id").eq("id", id).eq("org_id", org.id).maybeSingle();
  if (!row) return;
  await supabase.from("carpools").delete().eq("id", id).eq("org_id", org.id);
  await revalidateDay(supabase, row.event_id);
  redirect(`/admin/carpool?event=${row.event_id}`);
}

/** The builder map's route line for one car. Runs here rather than in the browser so
 * the routing fallbacks' API keys stay on the server. */
export async function routeCar(points: LatLon[]) {
  const { org } = await requireAdmin();
  return routeDrive(points.slice(0, 50).map((p) => ({ lat: Number(p.lat), lon: Number(p.lon) })), org.id);
}

const EMPTY_MATRIX: CostMatrix = { index: new Map(), durationMin: [], distanceKm: [] };

export type OptimizeResult =
  | { ok: true; going: DirSet; seatedAt: Record<string, string>; provider: string | null; moved: string[]; unassigned: number; message: string }
  | { error: string };

/** The builder's Optimize: seats this layout's GOING riders using real drive times
 * from the routing fallback chain (the same optimizer the auto-carpool cron uses).
 * mode "unplaced" seats whoever still needs a ride and keeps every existing seat;
 * mode "moved" first unseats the riders whose pickup spot changed since the layout
 * was built, then seats just them again. Works on the builder's unsaved state and
 * returns the new GOING section — nothing is saved until the admin clicks Save. */
export async function optimizeLayout(carpoolId: string | null, eventId: string, data: CarpoolDataV2, mode: "unplaced" | "moved"): Promise<OptimizeResult> {
  const { org } = await requireAdmin();
  const supabase = await createClient();
  const { data: event } = await supabase.from("events").select("*").eq("id", eventId).eq("org_id", org.id).maybeSingle();
  if (!event) return { error: "Day not found." };
  if (event.location_lat == null || event.location_lon == null) return { error: "This day has no location coordinates." };
  const destination = { lat: event.location_lat, lon: event.location_lon, label: event.location_name ?? event.title };

  const clean = upgradeCarpoolData(data, {});
  const day = await loadDayRiders(supabase, org.id, eventId);
  // People another layout already has are off-limits here.
  const { data: siblings } = await supabase.from("carpools").select("id, data").eq("event_id", eventId).eq("org_id", org.id);
  const taken = new Set((siblings ?? []).filter((s) => s.id !== carpoolId).flatMap((s) => [...layoutMembers(upgradeCarpoolData(s.data, {}))]));

  // This layout's view of everyone: origin overrides applied, guests included.
  const all = layoutRiders(day.riders, clean);
  const matchText = {
    ...Object.fromEntries(Object.keys(day.riders).map((id) => [id, clean.origins?.[id] ? `${day.riders[id].name} ${clean.origins[id].text}` : day.matchText[id]])),
    ...guestMatchText(clean),
  };
  const moved = mode === "moved" ? movedRiders(clean, all) : [];
  const movedSet = new Set(moved);
  // Unseat moved passengers from unlocked cars; a driver who moved keeps their car.
  const cars = [...clean.going.onCampus, ...clean.going.offCampus].map((c) =>
    c.locked ? c : { ...c, passengerIds: c.passengerIds.filter((p) => !movedSet.has(p)) });
  const seated = new Set(cars.flatMap((c) => c.passengerIds));
  const pool: Record<string, Rider> = {};
  for (const c of cars) if (all[c.driverId]) pool[c.driverId] = all[c.driverId];
  for (const id of seated) if (all[id]) pool[id] = all[id];
  const toSeat = mode === "moved"
    ? moved.filter((id) => !cars.some((c) => c.driverId === id))
    // Who needs a ride Going in this layout — the form's answer unless the layout changed it.
    : [...ridersIn(clean, "going", day, Object.keys(day.riders)), ...guestRiders(clean)].filter((id) => !seated.has(id) && !clean.going.diy.includes(id) && !taken.has(id));
  for (const id of toSeat) if (all[id]) pool[id] = all[id];

  const seen = new Set<string>();
  const points: LatLon[] = [];
  for (const r of Object.values(pool)) {
    if (!r.location) continue;
    const k = locationKey(r.location);
    if (!seen.has(k)) { seen.add(k); points.push(r.location); }
  }
  points.push({ lat: destination.lat, lon: destination.lon });

  const runId = await startRun(supabase, { orgId: org.id, eventId, trigger: "manual" });
  const routed = await driveMatrixWithSource(points, org.id);
  const maxStops = clean.maxStops ?? DEFAULT_MAX_STOPS;
  const res = optimizeCarpool(cars, pool, destination, routed?.matrix ?? EMPTY_MATRIX, { timing: leaveTiming(event, day.earliest) ?? undefined, hardStopCap: maxStops });
  const going: DirSet = { ...splitByCampus(res.cars, matchText, clean.collegeKeywords), diy: clean.going.diy };
  const seatedAt = { ...clean.seatedAt, ...seatSnapshot({ ...clean, going }, all) };
  const placed = toSeat.filter((id) => res.cars.some((c) => c.passengerIds.includes(id))).length;
  // Someone with a pickup spot left out while a car still has a seat: only the stop limit does that.
  const stopLimited = res.unassigned.some((id) => pool[id]?.location)
    && res.cars.some((c) => !c.locked && pool[c.driverId]?.location && c.passengerIds.length < c.capacity - 1);
  const message = `${mode === "moved" ? `Re-seated ${placed}/${toSeat.length} moved rider${toSeat.length === 1 ? "" : "s"}` : `Seated ${placed}/${toSeat.length} rider${toSeat.length === 1 ? "" : "s"}`}`
    + (res.unassigned.length ? ` · ${res.unassigned.length} couldn't be placed (${stopLimited ? `cars are at the ${maxStops}-stop limit — raise Max stops and Optimize again` : "no address or cars full"})` : "")
    + (routed ? ` · drive times via ${routed.provider}` : " · routing unavailable, used straight-line estimates");
  await updateRun(supabase, runId, { status: "done", detail: message.split(" · ")[0], provider: routed?.provider ?? null, carpoolId });
  return { ok: true, going, seatedAt, provider: routed?.provider ?? null, moved, unassigned: res.unassigned.length, message };
}

/** Link the team's carpool spreadsheet (the default for every layout): publishing a layout
 * then writes its rides tab there, with this admin's Google connection. */
export async function linkCarpoolSheet(_prev: { error?: string } | null, fd: FormData): Promise<{ error?: string } | null> {
  const { org, userId } = await requireAdmin();
  if (org.is_demo) return { error: "Demo teams can't link Google Sheets." };
  const parsed = parseSheetUrl(String(fd.get("url") ?? ""));
  if (!parsed) return { error: "That doesn't look like a Google Sheet URL." };
  try {
    await getSheetTabs(await getAccessToken(userId), parsed.spreadsheetId); // can this admin open it?
  } catch (e) {
    if (e instanceof Error && e.message === "google_unlinked") return { error: "Your Google connection expired — reconnect and try again." };
    if (e instanceof SheetApiError && (e.status === 403 || e.status === 404)) return { error: "Couldn't open that sheet with your Google account — check the link and sharing." };
    return { error: "Couldn't reach Google Sheets — try again." };
  }
  const { error } = await createAdminClient().from("carpool_sheet_links")
    .upsert({ org_id: org.id, spreadsheet_id: parsed.spreadsheetId, linked_by: userId }, { onConflict: "org_id" });
  if (error) return { error: error.message.includes("carpool_sheet_links") ? "Run migration 0044_carpool_sheet.sql first" : error.message };
  revalidatePath("/admin/carpool");
  return {};
}

export async function unlinkCarpoolSheet(): Promise<void> {
  const { org } = await requireAdmin();
  await createAdminClient().from("carpool_sheet_links").delete().eq("org_id", org.id);
  revalidatePath("/admin/carpool");
}

/** Register a member for a day from the builder's TOTAL panel, as if they'd answered
 * the form: DRIVERS = driving, OFF CAMPUS = needs a ride from home, ON CAMPUS = needs a
 * ride from their default campus spot (or `spot`, a pickup location id or "saved:<id>",
 * when they have none — `needSpot` asks for one), DIY = getting there themselves. */
export async function registerForDay(eventId: string, userId: string, col: GuestCol, spot?: string):
  Promise<{ ok: true; name: string; capacity: number | null } | { needSpot: true } | { error: string }> {
  const { org, userId: adminId } = await requireAdmin();
  const supabase = await createClient();
  const [{ data: ev }, { data: m }, { data: existing }] = await Promise.all([
    supabase.from("events").select("id").eq("id", eventId).eq("org_id", org.id).maybeSingle(),
    supabase.from("memberships").select("profile:profiles(*)").eq("org_id", org.id).eq("user_id", userId).maybeSingle(),
    supabase.from("rsvps").select("status").eq("event_id", eventId).eq("user_id", userId).maybeSingle(),
  ]);
  const p = m?.profile as unknown as Profile | null;
  if (!ev || !p) return { error: "That person or day isn't on your team." };
  const name = p.full_name || p.email;
  if (existing?.status === "yes") return { error: `${name} is already going.` };

  let pickup_location_id: string | null = null, pickup_address: string | null = null;
  if (col === "onCampus") {
    const chosen = spot || p.default_pickup_location_id || (p.default_saved_location_id ? `saved:${p.default_saved_location_id}` : "");
    if (!chosen) return { needSpot: true };
    if (chosen.startsWith("saved:")) pickup_address = chosen;
    else {
      const { data: pk } = await supabase.from("pickup_locations").select("id").eq("id", chosen).eq("org_id", org.id).maybeSingle();
      if (!pk) return { error: "That pickup spot isn't on your team." };
      pickup_location_id = pk.id;
    }
  }
  const ride: RideChoice = col === "drivers" ? "driver" : col === "diy" ? "self" : "needs_ride";
  const { rows: [row] } = await attachPickupCoords(supabase, userId, [{
    event_id: eventId, user_id: userId, status: "yes" as const, ride, seats: null,
    pickup_location_id, pickup_address, note: null, added_by: adminId,
  }], org.id);
  const { error } = await supabase.from("rsvps").upsert(row);
  if (error) return { error: error.message.includes("added_by") ? "Run migration 0047_rsvp_added_by.sql first" : error.message };
  after(() => syncSheetsForEvent(eventId));
  await revalidateDay(supabase, eventId);
  return { ok: true, name, capacity: ride === "driver" ? (p.car_passengers || 3) + 1 : null };
}

/** Undo registerForDay: deletes the RSVP, but only one an admin added from the builder
 * (a member's own answer is never deleted here). */
export async function unregisterFromDay(eventId: string, userId: string): Promise<{ ok: true } | { error: string }> {
  const { org } = await requireAdmin();
  const supabase = await createClient();
  const { data: ev } = await supabase.from("events").select("id").eq("id", eventId).eq("org_id", org.id).maybeSingle();
  if (!ev) return { error: "That day isn't on your team." };
  const { data, error } = await supabase.from("rsvps").delete().eq("event_id", eventId).eq("user_id", userId).not("added_by", "is", null).select("user_id");
  if (error) return { error: error.message };
  if (!data?.length) return { error: "They answered the form themselves, so their RSVP stays." };
  after(() => syncSheetsForEvent(eventId));
  await revalidateDay(supabase, eventId);
  return { ok: true };
}
