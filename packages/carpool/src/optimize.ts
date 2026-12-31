// Matrix-based optimization: seeds with the greedy `assignCarpool`, then runs a
// local-search improvement pass (move / swap passengers between cars) scoring
// routes with real drive time + distance from an OSRM `table` matrix instead of
// straight-line haversine. Falls back to a haversine estimate for any leg the
// matrix doesn't cover.

import { DEFAULT_MAX_STOPS } from './types'
import { assignCarpool } from './assign'
import { haversineKm, locationKey } from './geo'
import { carLeave, type LeaveTiming } from './leave'
import type { AssignOptions, AssignResult, Car, Destination, LatLon, Rider } from './types'

/** GET /table/v1/driving/{lon,lat;...}?annotations=duration,distance */
export function buildOsrmTableUrl(points: LatLon[], base = 'https://router.project-osrm.org'): string {
  const coords = points.map(p => `${p.lon},${p.lat}`).join(';')
  return `${base.replace(/\/+$/, '')}/table/v1/driving/${coords}?annotations=duration,distance`
}

export type CostMatrix = {
  /** locationKey → row/col index */
  index: Map<string, number>
  /** minutes, [from][to] */
  durationMin: (number | null)[][]
  /** km, [from][to] */
  distanceKm: (number | null)[][]
}

export function parseOsrmTable(points: LatLon[], json: unknown): CostMatrix | null {
  if (!json || typeof json !== 'object') return null
  const data = json as { code?: unknown; durations?: unknown; distances?: unknown }
  if (data.code !== 'Ok' || !Array.isArray(data.durations) || !Array.isArray(data.distances)) return null
  const index = new Map<string, number>()
  points.forEach((p, i) => index.set(locationKey(p), i))
  const durationMin = (data.durations as (number | null)[][]).map(row =>
    row.map(v => (typeof v === 'number' ? v / 60 : null)),
  )
  const distanceKm = (data.distances as (number | null)[][]).map(row =>
    row.map(v => (typeof v === 'number' ? v / 1000 : null)),
  )
  return { index, durationMin, distanceKm }
}

export type OptimizeOptions = AssignOptions & {
  /** Cost per minute of drive time (default 1). */
  timeWeight?: number
  /** Cost per km of drive distance (default 1) — with timeWeight balances both. */
  distWeight?: number
  /** Cost per passenger-minute spent riding (default 0.5) — stops a long route
   *  from scooping up riders "on the way" at the riders' expense. */
  rideTimeWeight?: number
  /** Max improvement sweeps (default 30). */
  maxPasses?: number
  /** "Leave as early as possible" day: also get everyone out early (see leave.ts). */
  timing?: LeaveTiming
}

/** Cost per person-minute of leaving (and so arriving) later: high enough that a shorter wait beats a
 * small detour, so times are grouped first and detours trimmed second. */
const WAIT_WEIGHT = 2
/** Cost per person-minute of arriving after the latest arrival. */
const LATE_WEIGHT = 20

const FALLBACK_KMH = 40 // haversine estimate when a leg is missing from the matrix

function leg(a: LatLon, b: LatLon, m: CostMatrix): { durMin: number; distKm: number } {
  const i = m.index.get(locationKey(a))
  const j = m.index.get(locationKey(b))
  if (i != null && j != null) {
    const dur = m.durationMin[i]?.[j]
    const dist = m.distanceKm[i]?.[j]
    if (dur != null && dist != null) return { durMin: dur, distKm: dist }
  }
  const km = haversineKm(a, b)
  return { durMin: (km / FALLBACK_KMH) * 60, distKm: km }
}

/**
 * Cost of a car's route, trying every ordering of its distinct stops (≤ hard
 * stop cap, so at most a handful) and taking the cheapest. Cost = driver route
 * (time + distance) plus a per-passenger charge for minutes spent riding.
 * Returns the cost and passengerIds reordered to match the best stop order.
 */
function bestRoute(
  car: Car,
  riders: Record<string, Rider>,
  destination: Destination,
  m: CostMatrix,
  timeWeight: number,
  distWeight: number,
  rideTimeWeight: number,
  mode: 'pickup' | 'dropoff',
): { cost: number; passengerIds: string[]; durMin: number } {
  const home = riders[car.driverId]?.location
  if (!home) return { cost: 0, passengerIds: [...car.passengerIds], durMin: 0 }

  // Bucket passengers by distinct stop.
  const stops = new Map<string, { loc: LatLon; ids: string[] }>()
  const unlocated: string[] = []
  for (const id of car.passengerIds) {
    const loc = riders[id]?.location
    if (!loc) { unlocated.push(id); continue }
    const key = locationKey(loc)
    const s = stops.get(key)
    if (s) s.ids.push(id)
    else stops.set(key, { loc, ids: [id] })
  }

  const stopList = [...stops.values()]
  if (stopList.length === 0) {
    const l = leg(home, destination, m)
    return {
      cost: l.durMin * timeWeight + l.distKm * distWeight,
      passengerIds: [...car.passengerIds],
      durMin: l.durMin,
    }
  }

  // Depth-first over stop orders, dropping any that already cost as much as the best one.
  // A leg costs its drive plus the minutes it adds for everyone on board.
  const n = stopList.length
  const start = mode === 'dropoff' ? destination : home
  const end = mode === 'dropoff' ? home : destination
  const fromStart = stopList.map(s => leg(start, s.loc, m))
  const toEnd = stopList.map(s => leg(s.loc, end, m))
  const between = stopList.map(s => stopList.map(t => leg(s.loc, t.loc, m)))
  const total = stopList.reduce((k, s) => k + s.ids.length, 0)
  const legCost = (l: { durMin: number; distKm: number }, moved: number) =>
    l.durMin * (timeWeight + (mode === 'dropoff' ? total - moved : moved) * rideTimeWeight) + l.distKm * distWeight

  let best = Infinity
  let bestOrder = stopList
  let bestDur = 0
  const order: number[] = []
  const used = stopList.map(() => false)
  // `moved` = passengers picked up (or dropped off) so far.
  const visit = (cost: number, dur: number, moved: number) => {
    if (cost >= best) return
    const last = order[order.length - 1]
    if (order.length === n) {
      const l = toEnd[last]
      const c = cost + legCost(l, moved)
      if (c < best) { best = c; bestOrder = order.map(i => stopList[i]); bestDur = dur + l.durMin }
      return
    }
    for (let i = 0; i < n; i++) {
      if (used[i]) continue
      const l = last == null ? fromStart[i] : between[last][i]
      used[i] = true
      order.push(i)
      visit(cost + legCost(l, moved), dur + l.durMin, moved + stopList[i].ids.length)
      order.pop()
      used[i] = false
    }
  }
  visit(0, 0, 0)
  return { cost: best, passengerIds: [...bestOrder.flatMap(s => s.ids), ...unlocated], durMin: bestDur }
}

/**
 * Greedy seed (assignCarpool) + local search: try moving each passenger to
 * another car and swapping passenger pairs between cars, accepting any change
 * that lowers total route cost while respecting capacity and the hard stop cap.
 */
export function optimizeCarpool(
  cars: Car[],
  riders: Record<string, Rider>,
  destination: Destination,
  matrix: CostMatrix,
  opts: OptimizeOptions = {},
): AssignResult {
  const mode = opts.mode ?? 'pickup'
  const timeWeight = opts.timeWeight ?? 1
  const distWeight = opts.distWeight ?? 1
  const rideTimeWeight = opts.rideTimeWeight ?? 0.5
  const hardStopCap = opts.hardStopCap ?? DEFAULT_MAX_STOPS
  const maxPasses = opts.maxPasses ?? 30

  const { timing } = opts

  // The same car comes up many times over the search.
  const seen = new Map<string, number>()
  const carCost = (car: Car) => {
    const key = [car.driverId, ...[...car.passengerIds].sort()].join()
    let cost = seen.get(key)
    if (cost == null) seen.set(key, (cost = freshCarCost(car)))
    return cost
  }
  const freshCarCost = (car: Car) => {
    const route = bestRoute(car, riders, destination, matrix, timeWeight, distWeight, rideTimeWeight, mode)
    if (!timing) return route.cost
    const { leave } = carLeave(car, timing.earliest)
    if (leave == null) return route.cost
    const people = car.passengerIds.length + 1
    // Leaving earlier = arriving earlier; getting there before check-in gains nothing.
    const arrive = leave + route.durMin
    const late = timing.arriveBy != null ? Math.max(0, arrive - timing.arriveBy) : 0
    return route.cost + people * (Math.max(arrive, timing.arriveFrom ?? 0) * WAIT_WEIGHT + late * LATE_WEIGHT)
  }
  const stopCount = (car: Car) => {
    const keys = new Set<string>()
    for (const id of car.passengerIds) {
      const loc = riders[id]?.location
      if (loc) keys.add(locationKey(loc))
    }
    return keys.size
  }
  const fits = (car: Car, extra: number) => car.passengerIds.length + extra <= car.capacity - 1
  const withPassengers = (car: Car, ids: string[]): Car => ({ ...car, passengerIds: ids })

  const improve = (start: Car[]): { cars: Car[]; cost: number } => {
    const current = start.map(c => ({ ...c, passengerIds: [...c.passengerIds] }))
    const costs = current.map(carCost)
    for (let pass = 0; pass < maxPasses; pass++) {
      let improved = false

      for (let a = 0; a < current.length; a++) {
        if (current[a].locked) continue
        for (const id of [...current[a].passengerIds]) {
          // Move `id` from car a to the best other car.
          for (let b = 0; b < current.length; b++) {
            if (!current[a].passengerIds.includes(id)) break // already moved
            if (b === a || current[b].locked || !fits(current[b], 1)) continue
            const candA = withPassengers(current[a], current[a].passengerIds.filter(x => x !== id))
            const candB = withPassengers(current[b], [...current[b].passengerIds, id])
            if (stopCount(candB) > hardStopCap) continue
            const newA = carCost(candA)
            const newB = carCost(candB)
            if (newA + newB < costs[a] + costs[b] - 1e-9) {
              current[a] = candA
              current[b] = candB
              costs[a] = newA
              costs[b] = newB
              improved = true
            }
          }
        }
      }

      // Swap pass: exchange one passenger between each pair of cars.
      for (let a = 0; a < current.length; a++) {
        if (current[a].locked) continue
        for (let b = a + 1; b < current.length; b++) {
          if (current[b].locked) continue
          for (const pa of [...current[a].passengerIds]) {
            for (const pb of [...current[b].passengerIds]) {
              // An earlier swap may have taken either of them to the other car.
              if (!current[a].passengerIds.includes(pa)) break
              if (!current[b].passengerIds.includes(pb)) continue
              const candA = withPassengers(current[a], current[a].passengerIds.map(x => (x === pa ? pb : x)))
              const candB = withPassengers(current[b], current[b].passengerIds.map(x => (x === pb ? pa : x)))
              if (stopCount(candA) > hardStopCap || stopCount(candB) > hardStopCap) continue
              const newA = carCost(candA)
              const newB = carCost(candB)
              if (newA + newB < costs[a] + costs[b] - 1e-9) {
                current[a] = candA
                current[b] = candB
                costs[a] = newA
                costs[b] = newB
                improved = true
              }
            }
          }
        }
      }

      if (!improved) break
    }
    return { cars: current, cost: costs.reduce((a, b) => a + b, 0) }
  }

  const seed = assignCarpool(cars, riders, destination, opts)
  let best = improve(seed.cars)
  let unassigned = seed.unassigned
  if (timing) {
    // A location-only start can leave late people spread over several cars, where no
    // single move or swap helps. Also start from cars filled in order of leave time.
    const byTime = seedByTime(cars, riders, timing, carCost, stopCount, hardStopCap)
    const alt = improve(byTime.cars)
    if (byTime.unassigned.length < unassigned.length || (byTime.unassigned.length === unassigned.length && alt.cost < best.cost)) {
      best = alt
      unassigned = byTime.unassigned
    }
  }

  // Final ordering: cheapest stop permutation per car.
  const ordered = best.cars.map(car =>
    car.locked || car.passengerIds.length === 0
      ? car
      : withPassengers(
          car,
          bestRoute(car, riders, destination, matrix, timeWeight, distWeight, rideTimeWeight, mode).passengerIds,
        ),
  )
  return { cars: ordered, unassigned }
}

/** Seats everyone still unplaced, earliest leavers first, each in the car where they add
 * the least cost. */
function seedByTime(
  cars: Car[],
  riders: Record<string, Rider>,
  timing: LeaveTiming,
  carCost: (car: Car) => number,
  stopCount: (car: Car) => number,
  hardStopCap: number,
): AssignResult {
  const out = cars.map(c => ({ ...c, passengerIds: [...c.passengerIds] }))
  const taken = new Set(out.flatMap(c => [c.driverId, ...c.passengerIds]))
  const waiting = Object.values(riders)
    .filter(r => !taken.has(r.id))
    .sort((a, b) => (timing.earliest[a.id] ?? 0) - (timing.earliest[b.id] ?? 0))
  const unassigned: string[] = []
  for (const r of waiting) {
    let bestCar: Car | null = null
    let bestAdd = Infinity
    if (r.location) {
      for (const car of out) {
        if (car.locked || car.passengerIds.length >= car.capacity - 1 || !riders[car.driverId]?.location) continue
        const cand = { ...car, passengerIds: [...car.passengerIds, r.id] }
        if (stopCount(cand) > hardStopCap) continue
        const add = carCost(cand) - carCost(car)
        if (add < bestAdd) { bestAdd = add; bestCar = car }
      }
    }
    if (bestCar) bestCar.passengerIds.push(r.id)
    else unassigned.push(r.id)
  }
  return { cars: out, unassigned }
}
