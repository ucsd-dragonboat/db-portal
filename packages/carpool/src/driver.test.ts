import { describe, expect, it } from 'vitest'
import { driverLegs, googleMapsDirUrl } from './driver'
import type { CarpoolDataV2, Rider } from './types'

const riders: Record<string, Rider> = {
  d: { id: 'd', name: 'Driver', location: { lat: 0, lon: 0 } },
  far: { id: 'far', name: 'Far', location: { lat: 0, lon: 0.9 } },
  near: { id: 'near', name: 'Near', location: { lat: 0, lon: 0.1 } },
  ghost: { id: 'ghost', name: 'Ghost', location: null },
}
const dest = { lat: 0, lon: 1 }
const dir = (cars: CarpoolDataV2['going']['onCampus']) => ({ onCampus: cars, offCampus: [], diy: [] })
const data = {
  going: dir([{ id: 'g:d', driverId: 'd', capacity: 5, passengerIds: ['far', 'ghost', 'near'] }]),
  back: dir([{ id: 'b:x', driverId: 'x', capacity: 5, passengerIds: [] }]),
}

describe('driverLegs', () => {
  it('finds only the directions the driver drives, stops nearest-first', () => {
    const legs = driverLegs(data, 'd', riders, dest)
    expect(legs.map((l) => l.dir)).toEqual(['going'])
    expect(legs[0].car.passengerIds.slice(0, 2)).toEqual(['near', 'far'])
    expect(legs[0].car.passengerIds).toContain('ghost')
    expect(legs[0].points.map((p) => p.who)).toEqual(['d', 'near', 'far', 'destination'])
  })
  it('without a destination keeps seat order and routes home → stops', () => {
    const [leg] = driverLegs(data, 'd', riders, null)
    expect(leg.car.passengerIds).toEqual(['far', 'ghost', 'near'])
    expect(leg.points.map((p) => p.who)).toEqual(['d', 'far', 'near'])
  })
  it('back is destination → stops → home', () => {
    const back = { going: dir([]), back: data.going }
    const [leg] = driverLegs(back, 'd', riders, dest)
    expect(leg.points.map((p) => p.who)).toEqual(['destination', 'far', 'near', 'd'])
    expect(leg.car.passengerIds.slice(0, 2)).toEqual(['far', 'near'])
  })

  it('a driver with no address still gets stops (seat order: no start to sort from) → destination', () => {
    const [leg] = driverLegs(data, 'd', { ...riders, d: { ...riders.d, location: null } }, dest)
    expect(leg.points.map((p) => p.who)).toEqual(['far', 'near', 'destination'])
  })
})

describe('googleMapsDirUrl', () => {
  it('needs two points', () => expect(googleMapsDirUrl([{ lat: 1, lon: 2 }])).toBeNull())
  it('origin, waypoints in order, destination', () => {
    const u = new URL(googleMapsDirUrl([{ lat: 1, lon: 2 }, { lat: 3, lon: 4 }, { lat: 5, lon: 6 }, { lat: 7, lon: 8 }])!)
    expect(u.searchParams.get('origin')).toBe('1,2')
    expect(u.searchParams.get('waypoints')).toBe('3,4|5,6')
    expect(u.searchParams.get('destination')).toBe('7,8')
    expect(u.searchParams.get('travelmode')).toBe('driving')
  })
  it('no waypoints for two points', () => expect(new URL(googleMapsDirUrl([{ lat: 1, lon: 2 }, { lat: 3, lon: 4 }])!).searchParams.has('waypoints')).toBe(false))
})
