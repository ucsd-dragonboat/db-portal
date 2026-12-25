"use server";

import { revalidatePath } from "next/cache";
import { EDITABLE, isEditKey, parseCell, type CellStored } from "@/lib/roster-cells";
import { isStatKey, parseStat, STAT_FIELDS, type StatKey } from "@/lib/stat-cells";
import { computeDriverStats } from "@db/carpool";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/session";
import { expireOrg, expireUser } from "@/lib/session-cache";
import { createClient } from "@/lib/supabase/server";
import { cleanHtml } from "@/lib/html";
import { disconnectGoogle } from "@/lib/google-sheets";
import { backfillCarpoolTrips } from "@/lib/carpool-trips";
import { createTeamCalendar, disconnectTeamCalendar, linkExistingCalendar, removeEventFromGoogle, syncBirthdaysToGoogle, syncEventToGoogle, syncTeamCalendarNow } from "@/lib/google-calendar";
import { notifyEventPosted } from "@/lib/notifications";
import { syncSheetsForMember } from "@/lib/sheet-sync";
import type { Profile } from "@/lib/database.types";

export type AdminState = { error?: string; ok?: boolean };

/** Retires a leaked/overshared join code — old links keep opening forms but stop auto-joining. */
export async function rotateJoinCode() {
  const { org } = await requireAdmin();
  const supabase = await createClient();
  await supabase.rpc("rotate_join_code", { org: org.id });
  expireOrg(org.id);
  revalidatePath("/admin/settings");
}
const str = (v: FormDataEntryValue | null) => (v === null || String(v).trim() === "" ? null : String(v).trim());

export async function createAnnouncement(_: AdminState, fd: FormData): Promise<AdminState> {
  const { org, userId } = await requireAdmin();
  const supabase = await createClient();
  const { error } = await supabase.from("announcements").insert({
    org_id: org.id, author_id: userId,
    title: String(fd.get("title")).trim(), body: cleanHtml(String(fd.get("body") ?? "")),
    pinned: fd.get("pinned") === "on",
  });
  if (error) return { error: error.message };
  revalidatePath("/dashboard"); revalidatePath("/admin/announcements");
  return { ok: true };
}

export async function deleteAnnouncement(fd: FormData) {
  await requireAdmin();
  const supabase = await createClient();
  await supabase.from("announcements").delete().eq("id", String(fd.get("id")));
  revalidatePath("/dashboard"); revalidatePath("/admin/announcements");
}

export async function togglePin(fd: FormData) {
  await requireAdmin();
  const supabase = await createClient();
  await supabase.from("announcements").update({ pinned: fd.get("pinned") === "true" }).eq("id", String(fd.get("id")));
  revalidatePath("/dashboard"); revalidatePath("/admin/announcements");
}

export async function deleteEvent(fd: FormData) {
  const { org } = await requireAdmin();
  const supabase = await createClient();
  const id = String(fd.get("id"));
  const { data: ev } = await supabase.from("events").select("group_id, google_event_id").eq("id", id).eq("org_id", org.id).maybeSingle();
  await supabase.from("events").delete().eq("id", id).eq("org_id", org.id);
  if (ev?.google_event_id) after(() => removeEventFromGoogle(org.id, ev.google_event_id));
  revalidatePath("/events"); revalidatePath("/dashboard"); revalidatePath("/admin/events");
  if (ev?.group_id) revalidatePath(`/groups/${ev.group_id}`);
  const back = String(fd.get("redirect") ?? "");
  if (back) redirect(back);
}

export async function setMemberRole(fd: FormData) {
  const { org, userId } = await requireAdmin();
  const target = String(fd.get("user_id"));
  if (target === userId) return; // don't demote yourself
  const supabase = await createClient();
  await supabase.from("memberships").update({ role: String(fd.get("role")) as "admin" | "member" })
    .eq("org_id", org.id).eq("user_id", target);
  expireUser(target);
  revalidatePath("/admin/members");
}

export async function removeMember(fd: FormData) {
  const { org, userId } = await requireAdmin();
  const target = String(fd.get("user_id"));
  if (target === userId) return;
  const supabase = await createClient();
  await supabase.from("memberships").delete().eq("org_id", org.id).eq("user_id", target);
  expireUser(target);
  after(() => syncBirthdaysToGoogle(org.id)); // take their birthday off the team Google Calendar
  revalidatePath("/admin/members");
}

export async function addPickupLocation(_: AdminState, fd: FormData): Promise<AdminState> {
  const { org } = await requireAdmin();
  const supabase = await createClient();
  const name = String(fd.get("name") ?? "").trim();
  if (!name) return { error: "Name is required" };
  const lat = str(fd.get("lat")), lon = str(fd.get("lon"));
  const { error } = await supabase.from("pickup_locations").insert({
    org_id: org.id, name, lat: lat ? Number(lat) : null, lon: lon ? Number(lon) : null,
    sort_order: Number(fd.get("sort_order") ?? 0) || 0,
  });
  if (error) return { error: error.message };
  revalidatePath("/admin/settings");
  return { ok: true };
}

/** Pickup locations "Add from saved locations": copies a saved location's name and coordinates. */
export async function addPickupFromSaved(_: AdminState, fd: FormData): Promise<AdminState> {
  const { org } = await requireAdmin();
  const supabase = await createClient();
  const { data: loc } = await supabase.from("saved_locations").select("name, lat, lon, sort_order")
    .eq("id", String(fd.get("saved_id"))).eq("org_id", org.id).maybeSingle();
  if (!loc) return { error: "Pick a saved location" };
  const { error } = await supabase.from("pickup_locations").insert({ org_id: org.id, name: loc.name, lat: loc.lat, lon: loc.lon, sort_order: loc.sort_order });
  if (error) return { error: error.message };
  revalidatePath("/admin/settings");
  return { ok: true };
}

export async function updatePickupLocation(_: AdminState, fd: FormData): Promise<AdminState> {
  const { org } = await requireAdmin();
  const supabase = await createClient();
  const name = String(fd.get("name") ?? "").trim();
  if (!name) return { error: "Name is required" };
  const lat = str(fd.get("lat")), lon = str(fd.get("lon"));
  const { error } = await supabase.from("pickup_locations").update({
    name, lat: lat ? Number(lat) : null, lon: lon ? Number(lon) : null,
    sort_order: Number(fd.get("sort_order") ?? 0) || 0,
  }).eq("id", String(fd.get("id"))).eq("org_id", org.id);
  if (error) return { error: error.message };
  revalidatePath("/admin/settings");
  return { ok: true };
}

export async function deletePickupLocation(fd: FormData) {
  await requireAdmin();
  const supabase = await createClient();
  await supabase.from("pickup_locations").delete().eq("id", String(fd.get("id")));
  revalidatePath("/admin/settings");
}

export async function addSavedLocation(_: AdminState, fd: FormData): Promise<AdminState> {
  const { org } = await requireAdmin();
  const supabase = await createClient();
  const name = String(fd.get("name") ?? "").trim();
  if (!name) return { error: "Name is required" };
  const lat = str(fd.get("lat")), lon = str(fd.get("lon"));
  const { error } = await supabase.from("saved_locations").insert({
    org_id: org.id, name,
    address: str(fd.get("address")), city: str(fd.get("city")), zipcode: str(fd.get("zipcode")),
    lat: lat ? Number(lat) : null, lon: lon ? Number(lon) : null,
    sort_order: Number(fd.get("sort_order") ?? 0) || 0,
  });
  if (error) return { error: error.message.includes("duplicate") ? "A saved location with that name already exists." : error.message };
  revalidatePath("/admin/settings");
  return { ok: true };
}

export async function updateSavedLocation(_: AdminState, fd: FormData): Promise<AdminState> {
  const { org } = await requireAdmin();
  const supabase = await createClient();
  const name = String(fd.get("name") ?? "").trim();
  if (!name) return { error: "Name is required" };
  const lat = str(fd.get("lat")), lon = str(fd.get("lon"));
  const { error } = await supabase.from("saved_locations").update({
    name,
    address: str(fd.get("address")), city: str(fd.get("city")), zipcode: str(fd.get("zipcode")),
    lat: lat ? Number(lat) : null, lon: lon ? Number(lon) : null,
    sort_order: Number(fd.get("sort_order") ?? 0) || 0,
  }).eq("id", String(fd.get("id"))).eq("org_id", org.id);
  if (error) return { error: error.message.includes("duplicate") ? "A saved location with that name already exists." : error.message };
  revalidatePath("/admin/settings");
  return { ok: true };
}

export async function deleteSavedLocation(fd: FormData) {
  await requireAdmin();
  const supabase = await createClient();
  await supabase.from("saved_locations").delete().eq("id", String(fd.get("id")));
  revalidatePath("/admin/settings");
}

/** Create one event per entry (used by the "add practice days" widget). Returns created ids in input order. */
export async function createEventsBatch(input: {
  kind: "practice" | "race" | "social" | "other";
  items: { title: string; starts_at: string; ends_at: string | null; rsvp_deadline: string | null; arrive_by: string | null }[];
  leave_asap: boolean; driver_stats: boolean;
  location_name: string | null; location_lat: number | null; location_lon: number | null; notes: string | null;
  /** When set, an event (group) wrapping all the days is created with this name. */
  groupName?: string | null;
  /** Or attach the new days to an existing group. */
  groupId?: string | null;
  /** Folder for a newly created group (Drive-style organization). */
  folderId?: string | null;
}): Promise<{ ids?: string[]; groupId?: string | null; error?: string }> {
  const { org, userId } = await requireAdmin();
  if (!input.items.length) return { error: "Add at least one date" };
  const supabase = await createClient();
  let groupId: string | null = input.groupId ?? null;
  if (!groupId && input.groupName) {
    const { data: g, error: ge } = await supabase.from("event_groups").insert({ org_id: org.id, name: input.groupName.trim(), kind: input.kind, folder_id: input.folderId ?? null, created_by: userId }).select("id").single();
    if (ge) return { error: ge.message };
    groupId = g.id;
  }
  const { data, error } = await supabase.from("events").insert(input.items.map((it) => ({
    org_id: org.id, created_by: userId, kind: input.kind, group_id: groupId, title: it.title, starts_at: it.starts_at, ends_at: it.ends_at, rsvp_deadline: it.rsvp_deadline,
    leave_asap: input.leave_asap, arrive_by: input.leave_asap ? it.arrive_by : null, driver_stats: input.driver_stats,
    location_name: input.location_name, location_lat: input.location_lat, location_lon: input.location_lon, notes: input.notes ? cleanHtml(input.notes) : null,
  }))).select("id, starts_at");
  if (error) return { error: error.message };
  after(async () => { for (const d of data ?? []) await syncEventToGoogle(d.id); }); // mirror to the team Google Calendar
  after(() => notifyEventPosted(org.id, (data ?? []).map((d) => d.id), userId));
  revalidatePath("/events"); revalidatePath("/dashboard"); revalidatePath("/admin/events");
  const order = new Map(input.items.map((it, i) => [it.starts_at, i]));
  revalidatePath("/groups", "layout");
  return { groupId, ids: (data ?? []).sort((a, b) => (order.get(new Date(a.starts_at).toISOString()) ?? 0) - (order.get(new Date(b.starts_at).toISOString()) ?? 0)).map((d) => d.id) };
}

/** Edit one day from the group overview: title, times, location, RSVP deadline, notes. */
export async function updateEventDay(input: {
  id: string; title: string; starts_at: string; ends_at: string | null; rsvp_deadline: string | null;
  location_name: string | null; location_lat: number | null; location_lon: number | null; notes: string | null;
  leave_asap: boolean; arrive_by: string | null; driver_stats: boolean;
}): Promise<AdminState> {
  const { org } = await requireAdmin();
  const supabase = await createClient();
  if (!input.title.trim()) return { error: "Title is required" };
  const { data: ev, error } = await supabase.from("events").update({
    title: input.title.trim(), starts_at: input.starts_at, ends_at: input.ends_at, rsvp_deadline: input.rsvp_deadline,
    location_name: input.location_name, location_lat: input.location_lat, location_lon: input.location_lon,
    notes: input.notes ? cleanHtml(input.notes) : null,
    leave_asap: input.leave_asap, arrive_by: input.leave_asap ? input.arrive_by : null, driver_stats: input.driver_stats,
    needs_info: false, // an edited day is no longer "missing info"
  }).eq("id", input.id).eq("org_id", org.id).select("group_id").maybeSingle();
  if (error) return { error: error.message };
  after(() => syncEventToGoogle(input.id)); // mirror to the team Google Calendar
  revalidatePath("/events"); revalidatePath("/dashboard"); revalidatePath("/admin/events"); revalidatePath(`/events/${input.id}`);
  revalidatePath("/statistics");
  if (ev?.group_id) revalidatePath(`/groups/${ev.group_id}`);
  return { ok: true };
}

// ---------- Drive-style event folders ----------

export async function createFolder(fd: FormData) {
  const { org } = await requireAdmin();
  const supabase = await createClient();
  const name = String(fd.get("name") ?? "").trim();
  const parentId = String(fd.get("parent_id") ?? "") || null;
  if (name) await supabase.from("event_folders").insert({ org_id: org.id, name, parent_id: parentId });
  revalidatePath("/admin/events");
}

export async function renameFolder(fd: FormData) {
  const { org } = await requireAdmin();
  const supabase = await createClient();
  const name = String(fd.get("name") ?? "").trim();
  if (name) await supabase.from("event_folders").update({ name }).eq("id", String(fd.get("id"))).eq("org_id", org.id);
  revalidatePath("/admin/events");
}

/** Deleting a folder keeps its events — their folder_id resets via the FK. */
export async function deleteFolder(fd: FormData) {
  const { org } = await requireAdmin();
  const supabase = await createClient();
  await supabase.from("event_folders").delete().eq("id", String(fd.get("id"))).eq("org_id", org.id);
  revalidatePath("/admin/events");
  redirect("/admin/events");
}

export async function moveGroupToFolder(fd: FormData) {
  const { org } = await requireAdmin();
  const supabase = await createClient();
  const folderId = String(fd.get("folder_id") ?? "");
  await supabase.from("event_groups").update({ folder_id: folderId || null }).eq("id", String(fd.get("group_id"))).eq("org_id", org.id);
  revalidatePath("/admin/events");
}

/** Re-parents a folder (Drive-style nesting). Refuses cycles: a folder can't move into itself or a descendant. */
export async function moveFolderToFolder(fd: FormData) {
  const { org } = await requireAdmin();
  const supabase = await createClient();
  const folderId = String(fd.get("folder_id"));
  const parentId = String(fd.get("parent_id") ?? "") || null;
  if (!folderId || folderId === parentId) return;
  if (parentId) {
    const { data: all } = await supabase.from("event_folders").select("id, parent_id").eq("org_id", org.id);
    const parentOf = new Map((all ?? []).map((f) => [f.id, f.parent_id]));
    for (let p: string | null = parentId; p; p = parentOf.get(p) ?? null) {
      if (p === folderId) return; // would create a cycle
    }
  }
  await supabase.from("event_folders").update({ parent_id: parentId }).eq("id", folderId).eq("org_id", org.id);
  revalidatePath("/admin/events");
}

export async function setFolderColor(fd: FormData) {
  const { org } = await requireAdmin();
  const supabase = await createClient();
  const color = String(fd.get("color") ?? "");
  if (color && !/^#[0-9a-fA-F]{6}$/.test(color)) return;
  await supabase.from("event_folders").update({ color: color || null }).eq("id", String(fd.get("id"))).eq("org_id", org.id);
  revalidatePath("/admin/events"); revalidatePath("/events");
}

export async function renameGroup(fd: FormData) {
  const { org } = await requireAdmin();
  const supabase = await createClient();
  const name = String(fd.get("name") ?? "").trim();
  if (name) await supabase.from("event_groups").update({ name }).eq("id", String(fd.get("id"))).eq("org_id", org.id);
  revalidatePath(`/groups/${String(fd.get("id"))}`); revalidatePath("/admin/events"); revalidatePath("/events");
}

export async function deleteGroup(fd: FormData) {
  const { org } = await requireAdmin();
  const supabase = await createClient();
  const id = String(fd.get("id"));
  if (fd.get("with_events") === "on") {
    const { data: evs } = await supabase.from("events").select("google_event_id").eq("group_id", id).eq("org_id", org.id).not("google_event_id", "is", null);
    await supabase.from("events").delete().eq("group_id", id).eq("org_id", org.id);
    if (evs?.length) after(async () => { for (const e of evs) await removeEventFromGoogle(org.id, e.google_event_id); });
  }
  await supabase.from("event_groups").delete().eq("id", id).eq("org_id", org.id);
  revalidatePath("/admin/events"); revalidatePath("/events"); revalidatePath("/dashboard");
  redirect("/admin/events");
}

export type MemberInput = { email: string; full_name?: string; address?: string | null; city?: string | null; zipcode?: string | null; lat?: number | null; lon?: number | null; car_passengers?: number | null; gender?: "male" | "female" | "other" | null; weight_lb?: number | null };

async function addOne(orgId: string, m: MemberInput) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_add_member", {
    p_org: orgId, p_email: m.email, p_full_name: m.full_name ?? "", p_address: m.address ?? null, p_city: m.city ?? null, p_zipcode: m.zipcode ?? null,
    p_lat: m.lat ?? null, p_lon: m.lon ?? null, p_car_passengers: m.car_passengers ?? null, p_gender: m.gender ?? null, p_weight_lb: m.weight_lb ?? null,
  });
  return { status: data as string | null, error: error?.message };
}

const optNum = (v: FormDataEntryValue | null) => { const s = String(v ?? "").trim(); return s ? Number(s) : null; };
/** "Passengers" column: a number; also accepts legacy Yes/No (Yes → 3). */
const passengers = (v: string | undefined | null): number | null => {
  const s = String(v ?? "").trim(); if (!s) return null;
  if (/^(y|yes|true|driver|drives)$/i.test(s)) return 3;
  if (/^(n|no|false)$/i.test(s)) return 0;
  const n = parseInt(s.replace(/[^0-9]/g, ""), 10); return Number.isFinite(n) ? Math.min(14, Math.max(0, n)) : null;
};
const normGender = (v: string | undefined | null): "male" | "female" | "other" | null => {
  const s = String(v ?? "").trim().toLowerCase(); if (!s) return null;
  if (s.startsWith("m")) return "male"; if (s.startsWith("f") || s.startsWith("w")) return "female"; return "other";
};

export async function addMember(_: AdminState, fd: FormData): Promise<AdminState & { status?: string }> {
  const { org } = await requireAdmin();
  const email = String(fd.get("email") ?? "").trim().toLowerCase();
  if (!email) return { error: "Email is required" };
  const g = str(fd.get("gender"));
  const r = await addOne(org.id, {
    email, full_name: String(fd.get("full_name") ?? "").trim(), address: str(fd.get("address")), city: str(fd.get("city")), zipcode: str(fd.get("zipcode")),
    lat: optNum(fd.get("lat")), lon: optNum(fd.get("lon")), car_passengers: optNum(fd.get("car_passengers")), gender: (g as "male" | "female" | "other" | null), weight_lb: optNum(fd.get("weight_lb")),
  });
  if (r.error) return { error: r.error };
  revalidatePath("/admin/members");
  return { ok: true, status: r.status ?? undefined };
}

/** Paste-a-sheet import. Header row with any of: Name, Email, Address, Latitude, Longitude, City, Zipcode, Drives, Gender, W(lb) / Weight. Tab or comma separated. */
export async function importMembers(_: AdminState, fd: FormData): Promise<AdminState & { summary?: string }> {
  const { org } = await requireAdmin();
  const text = String(fd.get("csv") ?? "").trim();
  if (!text) return { error: "Paste some rows first" };
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const sep = lines[0].includes("\t") ? "\t" : ",";
  const split = (l: string) => sep === "\t" ? l.split("\t") : (l.match(/("([^"]|"")*"|[^,]*)(,|$)/g) ?? []).map((c) => c.replace(/,$/, "").replace(/^"|"$/g, "").replace(/""/g, '"')).slice(0, -1);
  const header = split(lines[0]).map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => header.findIndex((h) => names.some((n) => h === n || h.startsWith(n)));
  const iEmail = col("email"), iName = col("name", "full name"), iAddr = col("address"), iLat = col("latitude", "lat"), iLon = col("longitude", "lon", "lng"),
    iCity = col("city"), iZip = col("zip"), iPass = col("passengers", "car passenger", "seats", "drives", "driver"), iGender = col("gender"), iW = col("w(lb)", "w (lb)", "weight", "w");
  if (iEmail < 0) return { error: 'Header must include an "Email" column' };
  let linked = 0, pending = 0, skipped = 0; const errors: string[] = [];
  for (const line of lines.slice(1)) {
    const c = split(line); const at = (i: number) => (i >= 0 ? (c[i] ?? "").trim() : "");
    const email = at(iEmail).toLowerCase(); if (!email.includes("@")) { skipped++; continue; }
    const r = await addOne(org.id, {
      email, full_name: at(iName), address: at(iAddr) || null, city: at(iCity) || null, zipcode: at(iZip) || null,
      lat: at(iLat) ? Number(at(iLat)) : null, lon: at(iLon) ? Number(at(iLon)) : null, car_passengers: passengers(at(iPass)), gender: normGender(at(iGender)),
      weight_lb: at(iW) ? Number(at(iW).replace(/[^0-9.]/g, "")) || null : null,
    });
    if (r.error) errors.push(`${email}: ${r.error}`); else if (r.status === "linked") linked++; else pending++;
  }
  revalidatePath("/admin/members");
  return { ok: true, summary: `${linked} linked to existing accounts, ${pending} added as pending${skipped ? `, ${skipped} skipped (no email)` : ""}${errors.length ? `. Errors: ${errors.join("; ")}` : ""}` };
}

/** Members roster cells typed / pasted / cleared / undone in the sheet (members-sheet.tsx).
 * Every value is re-checked here; only people on this team are touched. A batch is all
 * or nothing per person: one bad cell skips just that cell and is reported back. */
export async function updateMemberCells(changes: { userId: string; key: string; value: string }[]): Promise<{ ok: true; errors: string[] } | { error: string }> {
  const { org } = await requireAdmin();
  if (!Array.isArray(changes) || changes.length > 2000) return { error: "Too many cells at once." };
  const supabase = await createClient();
  const ids = [...new Set(changes.map((c) => String(c?.userId)))];
  const { data: mem } = await supabase.from("memberships").select("user_id").eq("org_id", org.id).in("user_id", ids);
  const onTeam = new Set((mem ?? []).map((m) => m.user_id));
  const errors: string[] = [];
  const byUser = new Map<string, Record<string, CellStored>>();
  for (const c of changes) {
    if (!onTeam.has(c.userId) || !isEditKey(c.key)) continue;
    const r = parseCell(c.key, String(c.value ?? ""));
    if ("error" in r) { errors.push(r.error); continue; }
    byUser.set(c.userId, { ...byUser.get(c.userId), [EDITABLE[c.key]]: r.value });
  }
  let birthdays = false;
  const results = await Promise.all([...byUser].map(([id, patch]) => supabase.from("profiles").update(patch as Partial<Profile>).eq("id", id)));
  for (const r of results) if (r.error) errors.push(r.error.message);
  for (const [id, patch] of byUser) {
    expireUser(id);
    if ("birthday" in patch) birthdays = true;
    after(() => syncSheetsForMember(id));
  }
  if (birthdays) after(() => syncBirthdaysToGoogle(org.id)); // keep the team Google Calendar's birthdays right
  revalidatePath("/admin/members");
  return { ok: true, errors: [...new Set(errors)] };
}

/** Members page checkbox: cap the roster (join code stops admitting new people at the cap). */
export async function setMemberCap(_: AdminState, fd: FormData): Promise<AdminState> {
  const { org } = await requireAdmin();
  const supabase = await createClient();
  const enabled = fd.get("enabled") === "on";
  const cap = enabled ? Math.floor(Number(fd.get("cap"))) : null;
  if (enabled && (!Number.isFinite(cap) || cap! < 1)) return { error: "Cap must be at least 1" };
  const { error } = await supabase.from("organizations").update({ member_cap: cap }).eq("id", org.id);
  if (error) return { error: error.message.includes("member_cap") ? "Run migration 0024_member_cap.sql first" : error.message };
  expireOrg(org.id);
  revalidatePath("/admin/members");
  return { ok: true };
}

/** Statistics page cells: the totals an admin typed. What's stored is the difference from
 * the computed total, recomputed here (not trusted from the page), so later carpools and
 * RSVPs keep adding to it. */
export async function updateStatCells(changes: { userId: string; key: string; value: string }[]): Promise<{ ok: true; errors: string[] } | { error: string }> {
  const { org } = await requireAdmin();
  if (!Array.isArray(changes) || changes.length > 2000) return { error: "Too many cells at once." };
  const supabase = await createClient();
  const ids = [...new Set(changes.map((c) => String(c?.userId)))];
  const [{ data: mem }, { data: trips }, { data: counts }] = await Promise.all([
    supabase.from("memberships").select("user_id").eq("org_id", org.id).in("user_id", ids),
    supabase.from("carpool_trips").select("driver_id, passenger_ids, distance_km, duration_min, event:events!inner(driver_stats)").eq("org_id", org.id).eq("event.driver_stats", true).in("driver_id", ids),
    supabase.rpc("attendance_counts", { org: org.id }),
  ]);
  const onTeam = new Set((mem ?? []).map((m) => m.user_id));
  const driven = computeDriverStats((trips ?? []).map((t) => ({ driverId: t.driver_id, passengerIds: t.passenger_ids, distanceKm: Number(t.distance_km), durationMin: Number(t.duration_min) })));
  const attended = new Map((counts ?? []).map((r) => [r.user_id, Number(r.n)]));
  const computed = (id: string, key: StatKey) =>
    key === "attendance" ? attended.get(id) ?? 0 : key === "drives" ? driven[id]?.timesDriven ?? 0 : key === "distance" ? driven[id]?.milesDriven ?? 0 : driven[id]?.minutesDriven ?? 0;
  const errors: string[] = [];
  const byUser = new Map<string, Record<string, number>>();
  for (const c of changes) {
    if (!onTeam.has(c.userId) || !isStatKey(c.key)) continue;
    const r = parseStat(c.key, String(c.value ?? ""));
    if ("error" in r) { errors.push(r.error); continue; }
    // Distance/minutes columns are numeric, so the unrounded difference makes the shown total exactly what was typed.
    byUser.set(c.userId, { ...byUser.get(c.userId), [STAT_FIELDS[c.key].column]: r.value - computed(c.userId, c.key) });
  }
  const results = await Promise.all([...byUser].map(([id, patch]) => supabase.from("profiles").update(patch as Partial<Profile>).eq("id", id)));
  for (const r of results) if (r.error) errors.push(r.error.message);
  for (const id of byUser.keys()) expireUser(id);
  revalidatePath("/statistics");
  return { ok: true, errors: [...new Set(errors)] };
}

/** Statistics → Driver Statistics: the gas fund split between drivers. Blank clears it. */
export async function setGasFund(raw: string): Promise<{ ok: true } | { error: string }> {
  const { org } = await requireAdmin();
  const t = String(raw ?? "").trim().replace(/[$,\s]/g, "");
  const value = t ? Number(t) : null;
  if (value !== null && (!Number.isFinite(value) || value < 0 || value > 1e7)) return { error: "The gas fund must be a dollar amount." };
  const supabase = await createClient();
  const { error } = await supabase.from("organizations").update({ gas_fund: value === null ? null : Math.round(value * 100) / 100 }).eq("id", org.id);
  if (error) return { error: error.message.includes("gas_fund") ? "Run migration 0045_gas_fund.sql first" : error.message };
  expireOrg(org.id);
  revalidatePath("/statistics");
  return { ok: true };
}

/** Statistics → Driver Statistics: the note under the gas fund. Blank clears it. */
export async function setGasFundNote(raw: string): Promise<{ ok: true } | { error: string }> {
  const { org } = await requireAdmin();
  const note = String(raw ?? "").trim();
  if (note.length > 2000) return { error: "Keep the note under 2,000 characters." };
  const supabase = await createClient();
  const { error } = await supabase.from("organizations").update({ gas_fund_note: note || null }).eq("id", org.id);
  if (error) return { error: error.message.includes("gas_fund_note") ? "Run migration 0046_gas_fund_note.sql first" : error.message };
  expireOrg(org.id);
  revalidatePath("/statistics");
  return { ok: true };
}

/** Statistics → Driver Statistics "Recount": records the drives missing from every
 * published carpool (empty cars, days with no location) under the current rule. */
export async function recountDrives(): Promise<{ ok: true; added: number; failed: number } | { error: string }> {
  const { org } = await requireAdmin();
  try {
    const r = await backfillCarpoolTrips(org.id);
    revalidatePath("/statistics");
    return { ok: true, ...r };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Recount failed" };
  }
}

export async function removePending(fd: FormData) {
  const { org } = await requireAdmin();
  const supabase = await createClient();
  await supabase.from("pending_members").delete().eq("org_id", org.id).eq("email", String(fd.get("email")));
  revalidatePath("/admin/members");
}

export async function disconnectGoogleAccount() {
  const { userId } = await requireAdmin();
  await disconnectGoogle(userId);
  revalidatePath("/admin/settings");
}

/** Connect the team Google Calendar — a new one, or an existing one the admin picks —
 * and mirror recent + future events into it. */
export async function connectTeamCalendarAction(_prev: { error?: string } | null, fd: FormData): Promise<{ error?: string } | null> {
  const { org, userId } = await requireAdmin();
  // Empty value = make a new calendar (the original behavior); otherwise the id of
  // one the admin already has.
  const calendarId = String(fd.get("calendar_id") ?? "").trim();
  try {
    if (calendarId) await linkExistingCalendar(org.id, userId, calendarId);
    else await createTeamCalendar(org.id, userId, org.name);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "failed";
    if (msg === "google_unlinked") return { error: "Your Google connection expired — reconnect above and try again." };
    if (/insufficient|scope/i.test(msg)) return { error: "Your Google connection predates calendar access. Disconnect above, connect again (the consent screen now includes Calendar), then retry." };
    if (/has not been used|accessNotConfigured|is disabled/i.test(msg)) return { error: "The Google Calendar API isn't enabled in your Google Cloud project — APIs & Services → Library → Google Calendar API → Enable, wait a minute, then retry." };
    return { error: `Couldn't ${calendarId ? "link that calendar" : "create the calendar"}: ${msg.slice(0, 200)}` };
  }
  revalidatePath("/admin/settings"); revalidatePath("/admin/events");
  return null;
}

/** Settings "Sync now" on the team calendar. */
export async function syncTeamCalendarAction(): Promise<AdminState & { summary?: string }> {
  const { org } = await requireAdmin();
  const r = await syncTeamCalendarNow(org.id);
  revalidatePath("/admin/settings");
  if ("error" in r) return { error: r.error };
  const n = (k: number, word: string) => `${k} ${word}${k === 1 ? "" : "s"}`;
  return { ok: true, summary: [`Pulled ${n(r.pulled, "change")}`, `pushed ${n(r.pushed, "event")}`, `${n(r.birthdays, "birthday")} updated`, ...(r.failed ? [`${r.failed} failed`] : []), ...(r.more ? ["more left — the automatic sync will finish it"] : [])].join(" · ") };
}

export async function disconnectTeamCalendarAction() {
  const { org } = await requireAdmin();
  await disconnectTeamCalendar(org.id);
  revalidatePath("/admin/settings");
}
