// Hand-written to match supabase/migrations/0001_init.sql.
// Regenerate later with: supabase gen types typescript --project-id <id> > src/lib/database.types.ts

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

type Row<T> = T;
type Insert<T, Optional extends keyof T> = Omit<T, Optional> & Partial<Pick<T, Optional>>;

export type Profile = {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  weight_lb: number | null;
  birthday: string | null; // YYYY-MM-DD (migration 0034)
  default_pickup_location_id: string | null; // migration 0035
  default_saved_location_id: string | null; // migration 0037
  gender: "male" | "female" | "other" | null;
  side_preference: "left" | "right" | "either" | null;
  can_steer: boolean;
  can_drum: boolean;
  address: string | null;
  city: string | null;
  zipcode: string | null;
  lat: number | null;
  lon: number | null;
  car_passengers: number;
  attendance_adjustment: number;
  /** Admin corrections to the Statistics driving totals (migration 0043). */
  drives_adjustment: number;
  miles_adjustment: number;
  minutes_adjustment: number;
  created_at: string;
  updated_at: string;
};

/** One run of the carpool algorithm (cron or an admin's Optimize) — migration 0031. */
export type SiteSettings = {
  id: boolean;
  demo_enabled: boolean;
  /** How long new demo sandboxes last, 1–168 (migration 0038). */
  demo_hours: number;
  updated_at: string;
};

/** One row per demo sandbox ever started (migration 0038); kept after the org is deleted. */
export type DemoLog = {
  org_id: string;
  started_at: string;
  ended_at: string | null;
};

/** Where an image is shown (migration 0039 image_refs). */
export type ImageRef = { kind: "announcement" | "event" | "form" | "response"; id: string; title: string; form_id: string | null };

/** A file in the admin Images panel (migration 0039 team_images). */
export type TeamImage = {
  name: string;
  size: number;
  mime: string | null;
  created_at: string;
  uploader: string | null;
  /** At the bucket root, from before team folders (migration 0036). */
  legacy: boolean;
  refs: ImageRef[];
};

/** Fixed-window counters behind allowRate (migration 0016). */
export type RateLimit = {
  key: string;
  count: number;
  window_start: string;
};

export type CarpoolRun = {
  id: string;
  org_id: string;
  event_id: string;
  carpool_id: string | null;
  form_id: string | null;
  attempts: number;
  trigger: "cron" | "manual";
  status: "queued" | "running" | "done" | "skipped" | "error";
  detail: string | null;
  provider: string | null;
  started_at: string;
  finished_at: string | null;
};

export type CarpoolTrip = {
  id: string;
  org_id: string;
  event_id: string;
  /** The layout this trip was published from (migration 0030). */
  carpool_id: string | null;
  direction: "going" | "back";
  driver_id: string;
  passenger_ids: string[];
  distance_km: number;
  duration_min: number;
  created_at: string;
};

export type PendingMember = {
  org_id: string;
  email: string;
  full_name: string;
  address: string | null;
  city: string | null;
  zipcode: string | null;
  lat: number | null;
  lon: number | null;
  car_passengers: number;
  gender: "male" | "female" | "other" | null;
  weight_lb: number | null;
  created_at: string;
};

export type Organization = {
  id: string;
  name: string;
  join_code: string;
  member_cap: number | null;
  /** A throwaway demo sandbox (migration 0032) — fake members, deleted at demo_expires_at. */
  is_demo: boolean;
  demo_expires_at: string | null;
  /** Statistics → Driver Statistics: the gas fund split by share of drives (migration 0045). */
  gas_fund: number | null;
  /** The admins' note shown under the gas fund (migration 0046). */
  gas_fund_note: string | null;
  created_by: string | null;
  created_at: string;
};

export type Membership = {
  org_id: string;
  user_id: string;
  role: "admin" | "member";
  created_at: string;
};

export type Announcement = {
  id: string;
  org_id: string;
  author_id: string | null;
  title: string;
  body: string;
  pinned: boolean;
  created_at: string;
};

export type EventKind = "practice" | "race" | "social" | "other";

export type SavedLocation = {
  id: string;
  org_id: string;
  name: string;
  address: string | null;
  city: string | null;
  zipcode: string | null;
  lat: number | null;
  lon: number | null;
  sort_order: number;
  created_at: string;
};

export type PickupLocation = {
  id: string;
  org_id: string;
  name: string;
  lat: number | null;
  lon: number | null;
  sort_order: number;
  active: boolean;
};

export type EventGroup = {
  id: string;
  org_id: string;
  name: string;
  kind: EventKind;
  folder_id: string | null; // Drive-style folder in the admin events tab
  created_by: string | null;
  created_at: string;
};

export type EventFolder = {
  id: string;
  org_id: string;
  name: string;
  parent_id: string | null; // folders can nest, Drive-style
  color: string | null;     // folder icon color (null = default grey)
  created_at: string;
};

/** Secret for a member's personal iCal feed — service-role-only table. */
export type UserCalendarToken = {
  user_id: string;
  token: string;
  created_at: string;
};

/** Google OAuth refresh token for Sheets sync — service-role-only table. */
export type UserGoogleToken = {
  user_id: string;
  google_email: string;
  refresh_token: string;
  access_token: string | null;
  access_expires_at: string | null;
  default_spreadsheet_id: string | null;
  created_at: string;
};

export type Event = {
  id: string;
  org_id: string;
  kind: EventKind;
  group_id: string | null;
  title: string;
  starts_at: string;
  ends_at: string | null;
  location_name: string | null;
  location_lat: number | null;
  location_lon: number | null;
  notes: string | null;
  rsvp_deadline: string | null;
  google_event_id: string | null; // mirrored event in the org's team Google Calendar
  leave_asap: boolean;            // migration 0048: leave as early as possible (no set leave time)
  arrive_by: string | null;       // latest arrival on a leave_asap day; starts_at is the earliest
  driver_stats: boolean;          // the day's drives count in the driver statistics
  needs_info: boolean;            // imported from Google, awaiting kind/group/details
  deadline_reminder_sent_at: string | null; // stamped once the "24h to RSVP deadline" email goes out
  created_by: string | null;
  created_at: string;
};

/** Per-user, per-org email notification preferences — all off by default. */
export type NotificationPrefs = {
  user_id: string;
  org_id: string;
  notify_email: string | null; // optional override; null = send to the account's own email
  event_posted: boolean;
  deadline_reminder: boolean;
  event_signup: boolean;
  form_submitted: boolean;
  carpool_auto_generated: boolean;
  updated_at: string;
};

/** One team Google Calendar per org — service-role-only table. */
export type GoogleCalendarSync = {
  org_id: string;
  user_id: string;
  calendar_id: string;
  sync_token: string | null;
  updated_at: string;
};

export type RideChoice = "none" | "driver" | "self" | "needs_ride";

export type Rsvp = {
  event_id: string;
  user_id: string;
  status: "yes" | "no" | "maybe";
  ride: RideChoice;
  seats: number | null;
  pickup_location_id: string | null;
  pickup_address: string | null;
  /** Geocoded pickup_address — null when blank or not found (migration 0029). */
  pickup_lat: number | null;
  pickup_lon: number | null;
  /** The earliest they can leave, "HH:MM:SS" local — asked on leave_asap days (migration 0048). */
  earliest_leave?: string | null;
  note: string | null;
  form_id: string | null;
  updated_at: string;
  /** The admin who registered this member from the carpool builder; cleared once the
   * member saves their own RSVP (migration 0047). */
  added_by?: string | null;
};

export type QuestionType = "short_text" | "long_text" | "single_choice" | "multi_choice" | "yes_no" | "number" | "info" | "day" | "section" | "file_upload";
export type FormQuestion = {
  id: string;
  type: QuestionType;
  label: string;
  help?: string;
  required?: boolean;
  options?: string[];
  event_id?: string; // type "day" only: position marker for that day's attendance question
  /** type "day" only: the day stays on the form but its attendance question isn't asked. */
  hidden?: boolean;
  /** The answer has to match this regex. See lib/pattern.ts for the accepted forms. */
  answer_pattern?: string;
  /** What the member is told when answer_pattern fails. */
  answer_error?: string;
  /** The question's own wording has to match this regex. Set on a template and carried
   * into every form made from it, so a question whose text is read downstream — a
   * Google Sheets column header, say — can't be reworded into something unrecognisable. */
  prompt_pattern?: string;
  /** type "section" only: where to go after this section — undefined = next section,
   * "submit", or another section marker's id (lib/form-sections.ts). A section marker's
   * label/help are the section's title/description. */
  after?: string;
  /** single_choice / yes_no (and "day", keyed by AttendanceChoice), "Go to section based on answer": option → target
   * ("next", "submit" or a section marker id). Present = turned on. */
  branch?: Record<string, string>;
  /** file_upload only (lib/form-files.ts): allowed FILE_KINDS keys (missing/empty = any
   * type), how many files, and the largest file in MB. */
  file_kinds?: string[];
  max_files?: number;
  max_mb?: number;
};

export type Form = {
  id: string;
  org_id: string;
  title: string;
  description: string;
  due_at: string | null;
  status: "draft" | "open" | "closed" | "template";
  questions: Json;   // FormQuestion[]
  ask_weight: boolean;
  campus_pickup: string | null; // migration 0037: fixed on-campus spot, null = riders choose
  banner?: Json | null; // migration 0049: { color?, image? } — see lib/form-banner.ts
  carpools_generated_at: string | null; // set once the auto-carpool cron has processed this form
  sheet_spreadsheet_id: string | null;  // linked Google Sheet; responses mirror into it
  sheet_tab_id: number | null;          // tab gid; null until the first sync creates the tab
  sheet_linked_by: string | null;       // whose Google token the sync uses
  deadline_reminder_sent_at: string | null; // stamped once the "24h to due date" email goes out
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type FormEvent = {
  form_id: string;
  event_id: string;
  sort_order: number;
  prompt: string | null;
};

export type FormResponse = {
  form_id: string;
  user_id: string;
  answers: Json;     // Record<questionId, string | string[] | number | boolean>
  submitted_at: string;
  first_submitted_at: string | null; // set by DB trigger; basis for the late flag
};

export type LineupRow = {
  id: string;
  org_id: string;
  event_id: string | null;
  name: string;
  boat_type: "open" | "womens" | "mixed";
  division: string | null;   // race-day division display name; null = practice/custom lineup
  boat_label: string | null; // "A", "B", ... within the division
  set_id: string | null;     // every boat × day one builder session produced
  data: Json;
  published: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type CarpoolRow = {
  id: string;
  org_id: string;
  event_id: string;
  /** A day can hold several layouts, each covering different people (migration 0030). */
  name: string;
  sort_order: number;
  created_at: string;
  data: Json;
  published: boolean;
  updated_at: string;
  /** Where publishing wrote this layout's tab (migration 0044). */
  sheet_spreadsheet_id: string | null;
  sheet_tab_id: number | null;
};

export type CarpoolSheetLink = {
  org_id: string;
  spreadsheet_id: string;
  linked_by: string | null;
  created_at: string;
};

export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: Row<Profile>;
        Insert: Insert<Profile, "phone" | "weight_lb" | "birthday" | "default_pickup_location_id" | "default_saved_location_id" | "gender" | "side_preference" | "can_steer" | "can_drum" | "address" | "city" | "zipcode" | "lat" | "lon" | "car_passengers" | "attendance_adjustment" | "drives_adjustment" | "miles_adjustment" | "minutes_adjustment" | "created_at" | "updated_at" | "full_name">;
        Update: Partial<Profile>;
        Relationships: [];
      };
      pending_members: {
        Row: Row<PendingMember>;
        Insert: Insert<PendingMember, "full_name" | "address" | "city" | "zipcode" | "lat" | "lon" | "car_passengers" | "gender" | "weight_lb" | "created_at">;
        Update: Partial<PendingMember>;
        Relationships: [
          { foreignKeyName: "pending_members_org_id_fkey"; columns: ["org_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ];
      };
      organizations: {
        Row: Row<Organization>;
        Insert: Insert<Organization, "id" | "member_cap" | "is_demo" | "demo_expires_at" | "gas_fund" | "gas_fund_note" | "created_by" | "created_at">;
        Update: Partial<Organization>;
        Relationships: [];
      };
      memberships: {
        Row: Row<Membership>;
        Insert: Insert<Membership, "role" | "created_at">;
        Update: Partial<Membership>;
        Relationships: [
          { foreignKeyName: "memberships_org_id_fkey"; columns: ["org_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
          { foreignKeyName: "memberships_user_id_fkey"; columns: ["user_id"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
        ];
      };
      announcements: {
        Row: Row<Announcement>;
        Insert: Insert<Announcement, "id" | "author_id" | "body" | "pinned" | "created_at">;
        Update: Partial<Announcement>;
        Relationships: [
          { foreignKeyName: "announcements_org_id_fkey"; columns: ["org_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
          { foreignKeyName: "announcements_author_id_fkey"; columns: ["author_id"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
        ];
      };
      saved_locations: {
        Row: Row<SavedLocation>;
        Insert: Insert<SavedLocation, "id" | "address" | "city" | "zipcode" | "lat" | "lon" | "sort_order" | "created_at">;
        Update: Partial<SavedLocation>;
        Relationships: [
          { foreignKeyName: "saved_locations_org_id_fkey"; columns: ["org_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ];
      };
      pickup_locations: {
        Row: Row<PickupLocation>;
        Insert: Insert<PickupLocation, "id" | "lat" | "lon" | "sort_order" | "active">;
        Update: Partial<PickupLocation>;
        Relationships: [
          { foreignKeyName: "pickup_locations_org_id_fkey"; columns: ["org_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ];
      };
      user_calendar_tokens: {
        Row: Row<UserCalendarToken>;
        Insert: Insert<UserCalendarToken, "created_at">;
        Update: Partial<UserCalendarToken>;
        Relationships: [
          { foreignKeyName: "user_calendar_tokens_user_id_fkey"; columns: ["user_id"]; isOneToOne: true; referencedRelation: "profiles"; referencedColumns: ["id"] },
        ];
      };
      carpool_sheet_links: {
        Row: Row<CarpoolSheetLink>;
        Insert: Insert<CarpoolSheetLink, "linked_by" | "created_at">;
        Update: Partial<CarpoolSheetLink>;
        Relationships: [];
      };
      user_google_tokens: {
        Row: Row<UserGoogleToken>;
        Insert: Insert<UserGoogleToken, "access_token" | "access_expires_at" | "default_spreadsheet_id" | "created_at">;
        Update: Partial<UserGoogleToken>;
        Relationships: [
          { foreignKeyName: "user_google_tokens_user_id_fkey"; columns: ["user_id"]; isOneToOne: true; referencedRelation: "profiles"; referencedColumns: ["id"] },
        ];
      };
      google_calendar_sync: {
        Row: Row<GoogleCalendarSync>;
        Insert: Insert<GoogleCalendarSync, "sync_token" | "updated_at">;
        Update: Partial<GoogleCalendarSync>;
        Relationships: [
          { foreignKeyName: "google_calendar_sync_org_id_fkey"; columns: ["org_id"]; isOneToOne: true; referencedRelation: "organizations"; referencedColumns: ["id"] },
          { foreignKeyName: "google_calendar_sync_user_id_fkey"; columns: ["user_id"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
        ];
      };
      event_folders: {
        Row: Row<EventFolder>;
        Insert: Insert<EventFolder, "id" | "parent_id" | "color" | "created_at">;
        Update: Partial<EventFolder>;
        Relationships: [
          { foreignKeyName: "event_folders_org_id_fkey"; columns: ["org_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ];
      };
      event_groups: {
        Row: Row<EventGroup>;
        Insert: Insert<EventGroup, "id" | "kind" | "folder_id" | "created_by" | "created_at">;
        Update: Partial<EventGroup>;
        Relationships: [
          { foreignKeyName: "event_groups_org_id_fkey"; columns: ["org_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ];
      };
      events: {
        Row: Row<Event>;
        Insert: Insert<Event, "id" | "kind" | "group_id" | "ends_at" | "location_name" | "location_lat" | "location_lon" | "notes" | "rsvp_deadline" | "google_event_id" | "leave_asap" | "arrive_by" | "driver_stats" | "needs_info" | "deadline_reminder_sent_at" | "created_by" | "created_at">;
        Update: Partial<Event>;
        Relationships: [
          { foreignKeyName: "events_org_id_fkey"; columns: ["org_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
          { foreignKeyName: "events_created_by_fkey"; columns: ["created_by"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
          { foreignKeyName: "events_group_id_fkey"; columns: ["group_id"]; isOneToOne: false; referencedRelation: "event_groups"; referencedColumns: ["id"] },
        ];
      };
      forms: {
        Row: Row<Form>;
        Insert: Insert<Form, "id" | "description" | "due_at" | "status" | "questions" | "ask_weight" | "campus_pickup" | "banner" | "carpools_generated_at" | "sheet_spreadsheet_id" | "sheet_tab_id" | "sheet_linked_by" | "deadline_reminder_sent_at" | "created_by" | "created_at" | "updated_at">;
        Update: Partial<Form>;
        Relationships: [
          { foreignKeyName: "forms_org_id_fkey"; columns: ["org_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
          { foreignKeyName: "forms_created_by_fkey"; columns: ["created_by"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
        ];
      };
      form_events: {
        Row: Row<FormEvent>;
        Insert: Insert<FormEvent, "sort_order" | "prompt">;
        Update: Partial<FormEvent>;
        Relationships: [
          { foreignKeyName: "form_events_form_id_fkey"; columns: ["form_id"]; isOneToOne: false; referencedRelation: "forms"; referencedColumns: ["id"] },
          { foreignKeyName: "form_events_event_id_fkey"; columns: ["event_id"]; isOneToOne: false; referencedRelation: "events"; referencedColumns: ["id"] },
        ];
      };
      form_responses: {
        Row: Row<FormResponse>;
        Insert: Insert<FormResponse, "answers" | "submitted_at" | "first_submitted_at">;
        Update: Partial<FormResponse>;
        Relationships: [
          { foreignKeyName: "form_responses_form_id_fkey"; columns: ["form_id"]; isOneToOne: false; referencedRelation: "forms"; referencedColumns: ["id"] },
          { foreignKeyName: "form_responses_user_id_fkey"; columns: ["user_id"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
        ];
      };
      rsvps: {
        Row: Row<Rsvp>;
        Insert: Insert<Rsvp, "ride" | "seats" | "pickup_location_id" | "pickup_address" | "pickup_lat" | "pickup_lon" | "note" | "form_id" | "updated_at" | "added_by">;
        Update: Partial<Rsvp>;
        Relationships: [
          { foreignKeyName: "rsvps_event_id_fkey"; columns: ["event_id"]; isOneToOne: false; referencedRelation: "events"; referencedColumns: ["id"] },
          { foreignKeyName: "rsvps_user_id_fkey"; columns: ["user_id"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
          { foreignKeyName: "rsvps_pickup_location_id_fkey"; columns: ["pickup_location_id"]; isOneToOne: false; referencedRelation: "pickup_locations"; referencedColumns: ["id"] },
          { foreignKeyName: "rsvps_form_id_fkey"; columns: ["form_id"]; isOneToOne: false; referencedRelation: "forms"; referencedColumns: ["id"] },
        ];
      };
      lineups: {
        Row: Row<LineupRow>;
        Insert: Insert<LineupRow, "id" | "event_id" | "boat_type" | "division" | "boat_label" | "set_id" | "data" | "published" | "created_by" | "created_at" | "updated_at">;
        Update: Partial<LineupRow>;
        Relationships: [
          { foreignKeyName: "lineups_org_id_fkey"; columns: ["org_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
          { foreignKeyName: "lineups_event_id_fkey"; columns: ["event_id"]; isOneToOne: false; referencedRelation: "events"; referencedColumns: ["id"] },
        ];
      };
      carpools: {
        Row: Row<CarpoolRow>;
        Insert: Insert<CarpoolRow, "id" | "name" | "sort_order" | "created_at" | "data" | "published" | "updated_at" | "sheet_spreadsheet_id" | "sheet_tab_id">;
        Update: Partial<CarpoolRow>;
        Relationships: [
          { foreignKeyName: "carpools_org_id_fkey"; columns: ["org_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
          { foreignKeyName: "carpools_event_id_fkey"; columns: ["event_id"]; isOneToOne: false; referencedRelation: "events"; referencedColumns: ["id"] },
        ];
      };
      site_settings: {
        Row: Row<SiteSettings>;
        Insert: Insert<SiteSettings, "id" | "demo_enabled" | "demo_hours" | "updated_at">;
        Update: Partial<SiteSettings>;
        Relationships: [];
      };
      demo_log: {
        Row: Row<DemoLog>;
        Insert: Insert<DemoLog, "started_at" | "ended_at">;
        Update: Partial<DemoLog>;
        Relationships: [];
      };
      rate_limits: {
        Row: Row<RateLimit>;
        Insert: Insert<RateLimit, "count" | "window_start">;
        Update: Partial<RateLimit>;
        Relationships: [];
      };
      carpool_runs: {
        Row: Row<CarpoolRun>;
        Insert: Insert<CarpoolRun, "id" | "carpool_id" | "form_id" | "attempts" | "detail" | "provider" | "started_at" | "finished_at">;
        Update: Partial<CarpoolRun>;
        Relationships: [];
      };
      carpool_trips: {
        Row: Row<CarpoolTrip>;
        Insert: Insert<CarpoolTrip, "id" | "carpool_id" | "created_at">;
        Update: Partial<CarpoolTrip>;
        Relationships: [
          { foreignKeyName: "carpool_trips_org_id_fkey"; columns: ["org_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
          { foreignKeyName: "carpool_trips_event_id_fkey"; columns: ["event_id"]; isOneToOne: false; referencedRelation: "events"; referencedColumns: ["id"] },
          { foreignKeyName: "carpool_trips_driver_id_fkey"; columns: ["driver_id"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
        ];
      };
      notification_prefs: {
        Row: Row<NotificationPrefs>;
        Insert: Insert<NotificationPrefs, "notify_email" | "event_posted" | "deadline_reminder" | "event_signup" | "form_submitted" | "carpool_auto_generated" | "updated_at">;
        Update: Partial<NotificationPrefs>;
        Relationships: [
          { foreignKeyName: "notification_prefs_user_id_fkey"; columns: ["user_id"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
          { foreignKeyName: "notification_prefs_org_id_fkey"; columns: ["org_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ];
      };
    };
    Views: Record<string, never>;
    Functions: {
      create_organization: { Args: { org_name: string }; Returns: string };
      join_organization: { Args: { code: string }; Returns: string };
      is_org_member: { Args: { org: string }; Returns: boolean };
      is_org_admin: { Args: { org: string }; Returns: boolean };
      shares_org_with: { Args: { other: string }; Returns: boolean };
      admin_of_user: { Args: { other: string }; Returns: boolean };
      user_has_password: { Args: { uid: string }; Returns: boolean };
      rotate_join_code: { Args: { org: string }; Returns: string };
      hit_rate_limit: { Args: { p_key: string; p_max: number; p_window: string }; Returns: boolean };
      create_demo_sandbox: { Args: { visitor: string }; Returns: string };
      cleanup_demo_sandboxes: { Args: { only_org?: string | null }; Returns: number };
      attendance_counts: { Args: { org: string }; Returns: { user_id: string; n: number }[] };
      team_images: { Args: { p_org: string }; Returns: TeamImage[] };
      orphan_images: { Args: { min_age: string }; Returns: string[] };
      form_file_meta: { Args: { p_paths: string[] }; Returns: { name: string; size: number; mime: string | null }[] };
      form_files_bytes: { Args: { p_org: string }; Returns: number };
      orphan_form_files: { Args: { min_age: string }; Returns: string[] };
      legacy_images_for: { Args: { p_org: string }; Returns: string[] };
      rewrite_image_path: { Args: { p_org: string; old_name: string; new_name: string }; Returns: number };
      claim_carpool_run: { Args: { p_skip: string[] }; Returns: CarpoolRun[] };
      recover_stale_carpool_runs: { Args: Record<string, never>; Returns: number };
      admin_add_member: {
        Args: { p_org: string; p_email: string; p_full_name?: string; p_address?: string | null; p_city?: string | null; p_zipcode?: string | null; p_lat?: number | null; p_lon?: number | null; p_car_passengers?: number | null; p_gender?: string | null; p_weight_lb?: number | null };
        Returns: string;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
