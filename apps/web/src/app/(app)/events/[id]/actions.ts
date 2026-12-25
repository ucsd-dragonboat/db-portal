"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { LEAVE_TIME_MISSING, needsLeaveTime, parseAttendance } from "@/lib/attendance";
import { notifyEventSignup } from "@/lib/notifications";
import { syncSheetsForEvent } from "@/lib/sheet-sync";
import { attachPickupCoords, notFoundWarning } from "@/lib/geocode";
import { saveDefaultPickup } from "@/lib/default-pickup";

export type RsvpState = { error?: string; saved?: boolean; warning?: string };

export async function submitRsvp(_: RsvpState, formData: FormData): Promise<RsvpState> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in" };
  const eventId = String(formData.get("event_id"));
  const values = parseAttendance(formData, "a_");
  if (!values) return { error: "Please pick an option (and a pickup spot if you chose On campus)." };
  const { data: ev } = await supabase.from("events").select("org_id, leave_asap").eq("id", eventId).maybeSingle();
  if (needsLeaveTime(ev, values)) return { error: LEAVE_TIME_MISSING };
  const { rows: [row], notFound } = await attachPickupCoords(supabase, user.id, [{ event_id: eventId, user_id: user.id, ...values }], ev?.org_id);
  const { error } = await supabase.from("rsvps").upsert(row);
  if (error) return { error: error.message.includes("pickup_lat") ? "Run migration 0029_rsvp_pickup_coords.sql first" : error.message };
  await saveDefaultPickup(supabase, user.id, formData, "a_", row);
  after(() => notifyEventSignup(eventId, user.id, values.status, values.ride));
  after(() => syncSheetsForEvent(eventId));
  revalidatePath(`/events/${eventId}`);
  revalidatePath("/events");
  return { saved: true, warning: notFoundWarning(notFound) };
}
