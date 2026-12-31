// Pure helpers for the Sheets-style rides layout (CarpoolDataV2): legacy-data
// upgrade, per-direction reconciliation against current RSVPs, placement, the
// TOTAL-panel campus grouping, and the discrepancy tracker.

import { MAX_MAX_STOPS } from './types'
import type { Car, CarpoolDataV2, CarpoolGuest, DirSet, LatLon, Origin, RideRole } from './types'
import { locationKey } from './geo'
import { DEFAULT_CARPOOL_HEADER, DEFAULT_COLLEGE_KEYWORDS } from './types'
import { cleanSheetColors } from './colors'

const GUEST_COLS = new Set(['drivers', 'offCampus', 'onCampus', 'diy'])
const isGuest = (x: unknown): x is CarpoolGuest => {
  const g = x as CarpoolGuest
  return !!g && typeof g === 'object' && typeof g.id === 'string' && typeof g.name === 'string' && GUEST_COLS.has(g.col)
}
const cleanGuest = (g: CarpoolGuest): CarpoolGuest => ({
  id: g.id, name: g.name, col: g.col,
  ...(typeof g.seats === 'number' && g.seats >= 1 ? { seats: Math.min(20, Math.round(g.seats)) } : {}),
})
const isLatLon = (x: unknown): x is LatLon => {
  const l = x as LatLon
  return !!l && typeof l === 'object' && Number.isFinite(l.lat) && Number.isFinite(l.lon)
}
function cleanOrigins(raw: unknown): { origins?: Record<string, Origin> } {
  if (!raw || typeof raw !== 'object') return {}
  const out: Record<string, Origin> = {}
  for (const [id, o] of Object.entries(raw as Record<string, unknown>)) {
    const v = o as Origin
    if (!v || typeof v.text !== 'string') continue
    out[id] = { text: v.text.slice(0, 200), location: isLatLon(v.location) ? { lat: v.location.lat, lon: v.location.lon } : null }
  }
  return Object.keys(out).length ? { origins: out } : {}
}
function cleanSheetNames(raw: unknown): { sheetNames?: Record<string, string> } {
  if (!raw || typeof raw !== 'object') return {}
  const out = Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'))
  return Object.keys(out).length ? { sheetNames: out } : {}
}

/** riderId → text the campus keywords match against (name + pickup-location name). */
export type MatchText = Record<string, string>

export type DirPrefix = 'g' | 'b'

const emptyDir = (): DirSet => ({ onCampus: [], offCampus: [], diy: [] })

/** First keyword (in list order) appearing case-insensitively in `text`, else null. */
export function matchKeyword(text: string, keywords: string[]): string | null {
  const t = text.toLowerCase()
  for (const k of keywords) {
    const needle = k.trim().toLowerCase()
    if (needle && t.includes(needle)) return k
  }
  return null
}

/** Split cars into on/off-campus grids by the DRIVER's keyword match. */
export function splitByCampus(cars: Car[], matchText: MatchText, keywords: string[]): { onCampus: Car[]; offCampus: Car[] } {
  const onCampus: Car[] = []
  const offCampus: Car[] = []
  for (const c of cars) (matchKeyword(matchText[c.driverId] ?? '', keywords) ? onCampus : offCampus).push(c)
  return { onCampus, offCampus }
}

const isCar = (x: unknown): x is Car => {
  const c = x as Car
  return !!c && typeof c === 'object' && typeof c.driverId === 'string' && typeof c.capacity === 'number' && Array.isArray(c.passengerIds)
}

const cleanCars = (raw: unknown, prefix: DirPrefix): Car[] =>
  (Array.isArray(raw) ? raw.filter(isCar) : []).map((c) => {
    const { comment, rows, ...rest } = c
    const passengerIds = c.passengerIds.filter((p): p is string => typeof p === 'string')
    const keptRows = rows && typeof rows === 'object'
      ? Object.entries(rows).filter(([id, n]) => passengerIds.includes(id) && Number.isInteger(n) && n >= 0 && n < 50) : []
    return {
      ...rest,
      id: `${prefix}:${c.driverId}`,
      passengerIds,
      ...(keptRows.length ? { rows: Object.fromEntries(keptRows) } : {}),
      ...(typeof comment === 'string' && comment.trim() ? { comment: comment.slice(0, 500) } : {}),
    }
  })

const cleanDir = (raw: unknown, prefix: DirPrefix): DirSet => {
  const d = (raw ?? {}) as Partial<DirSet>
  return {
    onCampus: cleanCars(d.onCampus, prefix),
    offCampus: cleanCars(d.offCampus, prefix),
    diy: Array.isArray(d.diy) ? d.diy.filter((x): x is string => typeof x === 'string') : [],
  }
}

const ROLES = new Set(['driver', 'rider', 'diy'])
const cleanRoleMap = (raw: unknown): Record<string, RideRole> | null => {
  if (!raw || typeof raw !== 'object') return null
  const out = Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter((e): e is [string, RideRole] => ROLES.has(e[1] as string)))
  return Object.keys(out).length ? out : null
}
const cleanRoles = (raw: unknown): { roles?: CarpoolDataV2['roles'] } => {
  const r = (raw ?? {}) as Record<string, unknown>
  const going = cleanRoleMap(r.going), back = cleanRoleMap(r.back)
  return going || back ? { roles: { ...(going ? { going } : {}), ...(back ? { back } : {}) } } : {}
}

/** Total upgrade-on-read: v2 rows are normalized, legacy `{cars,mode}` rows are
 * migrated (cars → going, split by campus; back empty), anything else becomes an
 * empty sheet. Never throws. */
export function upgradeCarpoolData(raw: unknown, matchText: MatchText): CarpoolDataV2 {
  const r = (raw ?? {}) as Record<string, unknown>
  if (r.v === 2) {
    return {
      v: 2,
      header: typeof r.header === 'string' ? r.header : DEFAULT_CARPOOL_HEADER,
      funFactQuestionId: typeof r.funFactQuestionId === 'string' ? r.funFactQuestionId : null,
      collegeKeywords: Array.isArray(r.collegeKeywords) && r.collegeKeywords.length
        ? r.collegeKeywords.filter((k): k is string => typeof k === 'string')
        : [...DEFAULT_COLLEGE_KEYWORDS],
      guests: Array.isArray(r.guests) ? r.guests.filter(isGuest).map(cleanGuest) : [],
      going: cleanDir(r.going, 'g'),
      back: cleanDir(r.back, 'b'),
      ...cleanRoles(r.roles),
      ...cleanOrigins(r.origins),
      ...cleanSheetNames(r.sheetNames),
      ...(cleanSheetColors(r.colors) ? { colors: cleanSheetColors(r.colors) } : {}),
      ...(Number.isInteger(r.maxStops) && (r.maxStops as number) >= 1 && (r.maxStops as number) <= MAX_MAX_STOPS ? { maxStops: r.maxStops as number } : {}),
      ...(r.seatedAt && typeof r.seatedAt === 'object'
        ? { seatedAt: Object.fromEntries(Object.entries(r.seatedAt as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string')) }
        : {}),
    }
  }
  const legacy = cleanCars(r.cars, 'g')
  return {
    v: 2,
    header: DEFAULT_CARPOOL_HEADER,
    funFactQuestionId: null,
    collegeKeywords: [...DEFAULT_COLLEGE_KEYWORDS],
    guests: [],
    going: { ...splitByCampus(legacy, matchText, DEFAULT_COLLEGE_KEYWORDS), diy: [] },
    back: emptyDir(),
  }
}

/** Re-project one direction onto the CURRENT drivers/riders: cars whose driver
 * left the event drop (typed-in drivers survive as long as they're still riders),
 * new RSVP'd drivers get a blank car in the grid their keyword match picks,
 * passengers and DIY are filtered to known riders, and a rider seated twice keeps
 * only the first placement. */
export function reconcileDirSet(
  dir: DirSet,
  drivers: { id: string; seats: number }[],
  riderIds: Set<string>,
  matchText: MatchText,
  keywords: string[],
  prefix: DirPrefix,
): DirSet {
  const seatsBy = new Map(drivers.map((d) => [d.id, d.seats]))
  const seen = new Set<string>()
  const keep = (cars: Car[]): Car[] =>
    cars.filter((c) => riderIds.has(c.driverId)).map((c) => ({
      ...c,
      id: `${prefix}:${c.driverId}`,
      capacity: c.capacity || seatsBy.get(c.driverId) || 1,
      passengerIds: c.passengerIds.filter((p) => {
        if (!riderIds.has(p) || seen.has(p)) return false
        seen.add(p)
        return true
      }),
    }))
  const onCampus = keep(dir.onCampus)
  const offCampus = keep(dir.offCampus)
  const placedDrivers = new Set([...onCampus, ...offCampus].map((c) => c.driverId))
  for (const d of drivers) {
    if (placedDrivers.has(d.id)) continue
    const car: Car = { id: `${prefix}:${d.id}`, driverId: d.id, capacity: d.seats, passengerIds: [] }
    ;(matchKeyword(matchText[d.id] ?? '', keywords) ? onCampus : offCampus).push(car)
  }
  const diy = dir.diy.filter((p) => riderIds.has(p) && !seen.has(p) && seen.add(p))
  return { onCampus, offCampus, diy }
}

/** `row` = the passenger cell it was dropped/typed into (they stay there); omitted = first free. */
export type PlaceTarget = { kind: 'car'; carId: string; row?: number } | { kind: 'diy' }

/** Seat a rider (car cell or DIY) in one direction — removed from anywhere else
 * in the SAME direction first. The single code path for drop and autocomplete. */
/** The car's passenger cells top to bottom (at least `seats` of them): people sit in the
 * row they were dropped into; anyone without one (or whose row is taken or gone) fills
 * the first free row, in list order. */
export function seatRows(car: Car, seats: number): (string | null)[] {
  const out: (string | null)[] = Array.from({ length: Math.max(seats, car.passengerIds.length) }, () => null)
  const rest: string[] = []
  for (const id of car.passengerIds) {
    const r = car.rows?.[id]
    if (r != null && r < out.length && out[r] == null) out[r] = id
    else rest.push(id)
  }
  for (const id of rest) out[out.indexOf(null)] = id
  return out
}

const withRow = (c: Car, riderId: string, row: number | undefined): Car => {
  const { [riderId]: _old, ...others } = c.rows ?? {}
  const rows = row == null ? others : { ...others, [riderId]: row }
  const { rows: _r, ...car } = c
  return Object.keys(rows).length ? { ...car, rows } : car
}

export function placeInDirSet(dir: DirSet, target: PlaceTarget, riderId: string): { dir: DirSet; error?: 'full' } {
  const cleared = removeFromDirSet(dir, riderId)
  if (target.kind === 'diy') return { dir: { ...cleared, diy: [...cleared.diy, riderId] } }
  let full = false
  const seat = (cars: Car[]): Car[] =>
    cars.map((c) => {
      if (c.id !== target.carId) return c
      if (c.driverId === riderId || c.passengerIds.length >= c.capacity - 1) { full = true; return c }
      if (target.row == null) return withRow({ ...c, passengerIds: [...c.passengerIds, riderId] }, riderId, undefined)
      // Pin everyone to the cell they're shown in now, so only the newcomer moves (onto
      // an occupied cell they take the first free one instead).
      const pinned: Record<string, number> = {}
      seatRows(c, c.capacity - 1).forEach((id, k) => { if (id) pinned[id] = k })
      return { ...c, passengerIds: [...c.passengerIds, riderId], rows: { ...pinned, [riderId]: target.row } }
    })
  const next = { ...cleared, onCampus: seat(cleared.onCampus), offCampus: seat(cleared.offCampus) }
  return full ? { dir, error: 'full' } : { dir: next }
}

export function removeFromDirSet(dir: DirSet, riderId: string): DirSet {
  const strip = (cars: Car[]) => cars.map((c) => (c.passengerIds.includes(riderId) ? withRow({ ...c, passengerIds: c.passengerIds.filter((p) => p !== riderId) }, riderId, undefined) : c))
  return { onCampus: strip(dir.onCampus), offCampus: strip(dir.offCampus), diy: dir.diy.filter((p) => p !== riderId) }
}

/** Type/drop someone into an empty Driver cell: unseat them in this direction,
 * then add their (empty) car to the chosen band. No-op if they already drive here. */
export function addDriverToDirSet(dir: DirSet, band: 'onCampus' | 'offCampus', riderId: string, capacity: number, prefix: DirPrefix): DirSet {
  if ([...dir.onCampus, ...dir.offCampus].some((c) => c.driverId === riderId)) return dir
  const cleared = removeFromDirSet(dir, riderId)
  const car: Car = { id: `${prefix}:${riderId}`, driverId: riderId, capacity: Math.max(2, capacity), passengerIds: [] }
  return { ...cleared, [band]: [...cleared[band], car] }
}

/** Delete a car column; its passengers simply become unplaced. */
export function removeCarFromDirSet(dir: DirSet, carId: string): DirSet {
  return { ...dir, onCampus: dir.onCampus.filter((c) => c.id !== carId), offCampus: dir.offCampus.filter((c) => c.id !== carId) }
}

/** Copy Going → Back (deep copy, ids re-keyed g:→b:). */
export function mirrorDirSet(going: DirSet): DirSet {
  const rekey = (cars: Car[]) => cars.map((c) => ({ ...c, id: `b:${c.driverId}`, passengerIds: [...c.passengerIds] }))
  return { onCampus: rekey(going.onCampus), offCampus: rekey(going.offCampus), diy: [...going.diy] }
}

/** A spot name for sorting: leading emoji/symbols ("➰ Petersoon Loop") don't count. */
const sortName = (s: string) => s.replace(/^[^\p{L}\p{N}]+/u, '')

/** TOTAL panel: needs-ride people bucketed under their campus keyword (list order).
 * `spots` (riderId → spot name) are riders whose answer was an on-campus pickup spot:
 * they're on campus even when no keyword matches (a typo in the spot or keyword can't
 * misfile them), under a heading with the spot's name, after the keyword groups (A → Z).
 * Everyone else unmatched is off campus. */
export function groupNeedsRide(needsRide: string[], matchText: MatchText, keywords: string[], spots: Record<string, string> = {}): { onCampus: { keyword: string; ids: string[] }[]; offCampus: string[] } {
  const byKeyword = new Map<string, string[]>()
  const bySpot = new Map<string, string[]>()
  const offCampus: string[] = []
  for (const id of needsRide) {
    const k = matchKeyword(matchText[id] ?? '', keywords)
    const spot = spots[id]?.trim()
    if (k) byKeyword.set(k, [...(byKeyword.get(k) ?? []), id])
    else if (spot) bySpot.set(spot, [...(bySpot.get(spot) ?? []), id])
    else offCampus.push(id)
  }
  return {
    onCampus: [
      ...keywords.filter((k) => byKeyword.has(k)).map((k) => ({ keyword: k, ids: byKeyword.get(k)! })),
      ...[...bySpot.keys()].sort((a, b) => sortName(a).localeCompare(sortName(b))).map((s) => ({ keyword: s, ids: bySpot.get(s)! })),
    ],
    offCampus,
  }
}

/** Everyone with a way there in this direction: driving a car, seated in one, or DIY.
 * Driving counts whatever the role bookkeeping says (a car copied Going → Back, or a
 * passenger made a driver in one direction, still has its driver covered). */
const placedIn = (dir: DirSet): Set<string> =>
  new Set([...[...dir.onCampus, ...dir.offCampus].flatMap((c) => [c.driverId, ...c.passengerIds]), ...dir.diy])

/** Discrepancy tracker rows. Placed = driving, seated in a car, or DIY. People placed in
 * both directions are covered and excluded; one direction only → flag the missing
 * side; needs-ride people placed nowhere → flag both. */
export function discrepancies(needsRide: string[], going: DirSet, back: DirSet): { id: string; needGoing: boolean; needBack: boolean }[] {
  const g = placedIn(going)
  const b = placedIn(back)
  const universe = new Set([...g, ...b, ...needsRide])
  const out: { id: string; needGoing: boolean; needBack: boolean }[] = []
  for (const id of universe) {
    const inG = g.has(id), inB = b.has(id)
    if (inG && inB) continue
    if (!inG && !inB && !needsRide.includes(id)) continue
    out.push({ id, needGoing: !inG, needBack: !inB })
  }
  return out
}

/** Everyone a layout claims: drivers, passengers and DIY riders in either direction.
 * Write-in guests (ids starting "x:") belong to the layout alone and are left out —
 * they can't clash with another layout. */
export function layoutMembers(d: CarpoolDataV2): Set<string> {
  const out = new Set<string>()
  for (const dir of [d.going, d.back]) {
    for (const c of [...dir.onCampus, ...dir.offCampus]) {
      out.add(c.driverId)
      for (const p of c.passengerIds) out.add(p)
    }
    for (const id of dir.diy) out.add(id)
  }
  for (const id of out) if (id.startsWith('x:')) out.delete(id)
  return out
}

/** Riders placed in this layout whose current location no longer matches where they
 * were when it was built (data.seatedAt). Riders with no snapshot are never "moved". */
export function movedRiders(d: CarpoolDataV2, current: Record<string, { location: LatLon | null } | undefined>): string[] {
  const at = d.seatedAt ?? {}
  return [...layoutMembers(d)].filter((id) => {
    if (!(id in at)) return false
    const loc = current[id]?.location
    return (loc ? locationKey(loc) : '') !== at[id]
  })
}

/** Snapshot of where every placed rider is now, for data.seatedAt. */
export function seatSnapshot(d: CarpoolDataV2, current: Record<string, { location: LatLon | null } | undefined>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const id of layoutMembers(d)) {
    if (!current[id]) continue
    const loc = current[id]!.location
    out[id] = loc ? locationKey(loc) : ''
  }
  return out
}

/** Drag a car left/right: move it before `beforeCarId` in `band` (end of the band
 * when null). Moving between the on/off-campus bands is allowed. */
export function moveCar(dir: DirSet, carId: string, band: 'onCampus' | 'offCampus', beforeCarId: string | null): DirSet {
  const car = [...dir.onCampus, ...dir.offCampus].find((c) => c.id === carId)
  if (!car || carId === beforeCarId) return dir
  const out: DirSet = { ...dir, onCampus: dir.onCampus.filter((c) => c.id !== carId), offCampus: dir.offCampus.filter((c) => c.id !== carId) }
  const list = [...out[band]]
  const at = beforeCarId ? list.findIndex((c) => c.id === beforeCarId) : -1
  list.splice(at < 0 ? list.length : at, 0, car)
  return { ...out, [band]: list }
}

/** Where someone is in one direction. */
export type Spot = { kind: 'driver'; carId: string } | { kind: 'passenger'; carId: string; index: number } | { kind: 'diy' } | { kind: 'none' }

export function spotOf(dir: DirSet, id: string): Spot {
  for (const c of [...dir.onCampus, ...dir.offCampus]) {
    if (c.driverId === id) return { kind: 'driver', carId: c.id }
    const i = c.passengerIds.indexOf(id)
    if (i >= 0) return { kind: 'passenger', carId: c.id, index: i }
  }
  return dir.diy.includes(id) ? { kind: 'diy' } : { kind: 'none' }
}

/** Drop someone onto a car's driver cell: they take over that car (its seats and
 * passengers), and the old driver takes their previous spot — their seat in another
 * car, their own car, DIY, or nowhere. Returns where the old driver ended up. */
export function swapDriver(dir: DirSet, carId: string, newDriverId: string, prefix: DirPrefix): { dir: DirSet; oldDriverId: string; oldDriverSpot: Spot['kind'] } | null {
  const target = [...dir.onCampus, ...dir.offCampus].find((c) => c.id === carId)
  if (!target || target.driverId === newDriverId) return null
  const oldDriverId = target.driverId
  const from = spotOf(dir, newDriverId)
  const map = (cars: Car[]): Car[] => cars.map((c) => {
    if (c.id === carId) {
      // A passenger of this same car swaps seats with the driver.
      const passengerIds = c.passengerIds.map((p) => (p === newDriverId ? oldDriverId : p))
      return { ...c, id: `${prefix}:${newDriverId}`, driverId: newDriverId, passengerIds }
    }
    if (from.kind === 'driver' && c.id === from.carId) return { ...c, id: `${prefix}:${oldDriverId}`, driverId: oldDriverId }
    if (from.kind === 'passenger' && c.id === from.carId) return { ...c, passengerIds: c.passengerIds.map((p) => (p === newDriverId ? oldDriverId : p)) }
    return c
  })
  const diy = from.kind === 'diy' ? dir.diy.map((p) => (p === newDriverId ? oldDriverId : p)) : dir.diy
  return { dir: { onCampus: map(dir.onCampus), offCampus: map(dir.offCampus), diy }, oldDriverId, oldDriverSpot: from.kind }
}
