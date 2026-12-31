import type { SheetColors } from './colors'
export type LatLon = { lat: number; lon: number }

export type Rider = {
  id: string
  name: string
  location: LatLon | null
}

export type Car = {
  id: string
  driverId: string
  /** Total seats including the driver. */
  capacity: number
  passengerIds: string[]
  /** Which passenger row (0-based) someone was dropped into, so they stay in that
   * cell instead of packing to the top. Passengers without one fill the free rows. */
  rows?: Record<string, number>
  locked?: boolean
  /** Free-text note shown in a cell under the car's passengers (e.g. "leaving 7:15 from Pepper Canyon"). */
  comment?: string
}

export type Destination = LatLon & { label?: string }

export type Mode = 'pickup' | 'dropoff'

/** Optimize's stop limit per car unless a layout sets its own, and the most it may set
 * (every stop order is tried, so the work grows fast with each stop). */
export const DEFAULT_MAX_STOPS = 3
export const MAX_MAX_STOPS = 6

export type AssignOptions = {
  mode?: Mode
  /** km-equivalent cost added per distinct stop already on a car. */
  stopPenaltyKm?: number
  /** Try not to exceed this many distinct stops per car. */
  softStopCap?: number
  /** Never exceed this many distinct stops per car. */
  hardStopCap?: number
}

export type AssignResult = {
  cars: Car[]
  unassigned: string[]
}

/** One direction of the rides sheet: cars grouped by campus, plus self-transport. */
export type DirSet = {
  onCampus: Car[]
  offCampus: Car[]
  /** Rider ids who get themselves there (DIY). */
  diy: string[]
}

/** Which TOTAL-panel column a hand-typed guest was written into. */
export type GuestCol = 'drivers' | 'offCampus' | 'onCampus' | 'diy'

/** A name typed directly into the TOTAL panel — not a roster member, no location.
 * Ids are namespaced `x:<random>` so they can sit in passengerIds like anyone. */
export type CarpoolGuest = {
  id: string
  name: string
  col: GuestCol
  /** Car size including the driver, for a guest who drives (default 5). */
  seats?: number
}

/** Where someone starts from in this layout: the text shown, and where it is on the
 * map (null = couldn't be found). For a guest it's their only location; for a member
 * it overrides the RSVP's pickup/home for this layout only. */
export type Origin = { text: string; location: LatLon | null }

/** carpools.data, version 2 — the Sheets-style layout with separate directions.
 * Car ids are namespaced `g:<driverId>` / `b:<driverId>` so map layers stay unique. */
export type CarpoolDataV2 = {
  v: 2
  /** Editable black banner line at the top of the sheet. */
  header: string
  /** Form question shown in the yellow Name | Response panel. */
  funFactQuestionId: string | null
  /** Campus grouping keywords, matched case-insensitively against name + pickup. */
  collegeKeywords: string[]
  /** Hand-typed temporary people in the TOTAL panel. */
  guests: CarpoolGuest[]
  going: DirSet
  back: DirSet
  /** Where each placed rider was (locationKey) when the layout was last built or
   * saved. A rider whose current spot differs has moved since — the builder offers
   * to re-seat just them. Missing on older rows. */
  seatedAt?: Record<string, string>
  /** Most pickup stops Optimize gives one car in this layout; missing = DEFAULT_MAX_STOPS. */
  maxStops?: number
  /** Per-direction ride roles that differ from the person's form response (this layout
   * only — the RSVP is never edited). Missing = same as the form. */
  roles?: { going?: Record<string, RideRole>; back?: Record<string, RideRole> }
  /** This layout's colour overrides (colors.ts); missing = the Master Sheet's colours. */
  colors?: SheetColors
  /** Per-person starting points for this layout (guests' locations, members' overrides). */
  origins?: Record<string, Origin>
  /** Response-sheet name (normalized) → who it became in this layout: a guest id, or
   * the member it was linked to — so a re-import updates instead of duplicating. */
  sheetNames?: Record<string, string>
}

/** How someone gets there: drives, needs a ride, or gets there themselves. */
export type RideRole = 'driver' | 'rider' | 'diy'

/** The pre-sheet shape ({ cars, mode }) still stored on old rows. */
export type LegacyCarpoolData = { cars: Car[]; mode: Mode }

export const DEFAULT_CARPOOL_HEADER = 'LEAVE BY **:**AM, ISLAND BY **:**AM'
export const DEFAULT_COLLEGE_KEYWORDS = ['SEVENTH', 'MARSHALL', 'SIXTH', 'MUIR', 'REVELLE', 'EIGHTH', 'WARREN', 'TRANSFER']
