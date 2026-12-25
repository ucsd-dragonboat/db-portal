// "Leave as early as possible" days: a car can only leave once everyone in it is free,
// so it leaves at the latest of its people's earliest times. All times are minutes
// after local midnight on the day.

import type { Car, CarpoolDataV2 } from './types'

export type LeaveTiming = {
  /** Person id → the earliest they can leave; missing = they haven't said. */
  earliest: Record<string, number>
  /** Earliest useful arrival (check-in). Leaving sooner than this needs isn't rewarded. */
  arriveFrom?: number | null
  /** Latest arrival. */
  arriveBy?: number | null
}

export type CarLeave = {
  /** null = nobody in the car has given a time. */
  leave: number | null
  /** Whoever the car leaves for (the people free last), when someone else could go sooner. */
  waitingOn: string[]
  /** People with no time given — not guessed, just flagged. */
  missing: string[]
}

export function carLeave(car: Pick<Car, 'driverId' | 'passengerIds'>, earliest: Record<string, number>): CarLeave {
  const people = [car.driverId, ...car.passengerIds]
  const known = people.filter((id) => earliest[id] != null)
  if (!known.length) return { leave: null, waitingOn: [], missing: people }
  const leave = Math.max(...known.map((id) => earliest[id]))
  const last = known.filter((id) => earliest[id] === leave)
  return { leave, waitingOn: last.length < known.length ? last : [], missing: people.filter((id) => earliest[id] == null) }
}

/** "13:30" / "13:30:00" → 810; null when it isn't a time. */
export function parseClock(s: string | null | undefined): number | null {
  const m = s?.match(/^(\d{1,2}):(\d{2})/)
  if (!m || +m[1] > 23 || +m[2] > 59) return null
  return +m[1] * 60 + +m[2]
}

/** 810 → "1:30 PM" (past midnight → "12:30 AM (next day)"). */
export function clockLabel(min: number): string {
  const t = Math.round(min), day = Math.floor(t / 1440), m = ((t % 1440) + 1440) % 1440
  const h = Math.floor(m / 60)
  return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}${day > 0 ? ' (next day)' : ''}`
}

/** GOING cars with their leave time written ahead of any typed comment — what members
 * and Copy for Sheets show. The stored layout never has it, so it can't go stale. */
export function withLeaveTimes(d: CarpoolDataV2, earliest: Record<string, number>): CarpoolDataV2 {
  const f = (c: Car): Car => {
    const { leave } = carLeave(c, earliest)
    return leave == null ? c : { ...c, comment: [`Leaves ${clockLabel(leave)}`, c.comment].filter(Boolean).join(' · ') }
  }
  return { ...d, going: { ...d.going, onCampus: d.going.onCampus.map(f), offCampus: d.going.offCampus.map(f) } }
}
