// One driver's car(s) in a layout, for the driver page: who they're picking up in
// what order and the points to route through. Pure — the web app loads the riders.

import type { Car, CarpoolDataV2, Destination, LatLon, Rider } from './types'
import { orderStops } from './assign'

/** A point on the drive: a rider's place (driver or passenger), or the destination. */
export type LegPoint = LatLon & { who: string | 'destination' }

export type DriverLeg = {
  dir: 'going' | 'back'
  /** The car with its passengers in suggested order (nearest-first). */
  car: Car
  /** Going: driver's place → stops → destination; back: destination → stops → driver's
   * place. Anything without a location (a rider, the driver, no destination) is left out. */
  points: LegPoint[]
}

/** The driver's car in each direction they drive (none, one or both). Without a
 * destination the stops keep their seat order. */
export function driverLegs(data: Pick<CarpoolDataV2, 'going' | 'back'>, driverId: string, riders: Record<string, Rider>, destination: Destination | null): DriverLeg[] {
  const legs: DriverLeg[] = []
  const at = (id: string): LegPoint[] => {
    const l = riders[id]?.location
    return l ? [{ lat: l.lat, lon: l.lon, who: id }] : []
  }
  const dest: LegPoint[] = destination ? [{ lat: destination.lat, lon: destination.lon, who: 'destination' }] : []
  for (const dir of ['going', 'back'] as const) {
    const d = data[dir]
    const found = [...d.onCampus, ...d.offCampus].find((c) => c.driverId === driverId)
    if (!found) continue
    const car = destination ? orderStops(found, riders, destination, dir === 'going' ? 'pickup' : 'dropoff') : found
    const stops = car.passengerIds.flatMap(at)
    const points = dir === 'going' ? [...at(driverId), ...stops, ...dest] : [...dest, ...stops, ...at(driverId)]
    legs.push({ dir, car, points })
  }
  return legs
}

/** Turn-by-turn directions through `points` in order (Google Maps URL, no key).
 * null with fewer than 2 points. */
export function googleMapsDirUrl(points: LatLon[]): string | null {
  if (points.length < 2) return null
  const ll = (p: LatLon) => `${p.lat},${p.lon}`
  const q = new URLSearchParams({ api: '1', origin: ll(points[0]), destination: ll(points[points.length - 1]), travelmode: 'driving' })
  if (points.length > 2) q.set('waypoints', points.slice(1, -1).map(ll).join('|'))
  return `https://www.google.com/maps/dir/?${q}`
}
