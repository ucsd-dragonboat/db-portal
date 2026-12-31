import { describe, expect, it } from 'vitest'
import { carLeave, clockLabel, parseClock, withLeaveTimes } from './leave'
import { optimizeCarpool, type CostMatrix } from './optimize'
import { upgradeCarpoolData } from './sheet'
import type { Car, Rider } from './types'

const none: CostMatrix = { index: new Map(), durationMin: [], distanceKm: [] }
const dest = { lat: 33.5, lon: -117.2 }
const at = (id: string, dx = 0): Rider => ({ id, name: id, location: { lat: 32.88 + dx, lon: -117.23 } })
const roster = (...rs: Rider[]) => Object.fromEntries(rs.map((r) => [r.id, r]))
const car = (driverId: string, capacity = 3, extra: Partial<Car> = {}): Car => ({ id: driverId, driverId, capacity, passengerIds: [], ...extra })
const h = (n: number) => n * 60
const withRider = (cars: Car[], id: string) => cars.find((c) => c.passengerIds.includes(id))?.driverId

describe('carLeave', () => {
  it('leaves when the last person is free and names them', () => {
    expect(carLeave({ driverId: 'd', passengerIds: ['a', 'b'] }, { d: h(9), a: h(13), b: h(10) })).toEqual({ leave: h(13), waitingOn: ['a'], missing: [] })
  })
  it('flags people with no time instead of guessing', () => {
    expect(carLeave({ driverId: 'd', passengerIds: ['a'] }, { d: h(9) })).toEqual({ leave: h(9), waitingOn: [], missing: ['a'] })
    expect(carLeave({ driverId: 'd', passengerIds: [] }, {}).leave).toBeNull()
  })
})

describe('clock', () => {
  it('reads and prints times', () => {
    expect(parseClock('13:30:00')).toBe(810)
    expect(parseClock('nope')).toBeNull()
    expect([0, 720, 810, 1500].map(clockLabel)).toEqual(['12:00 AM', '12:00 PM', '1:30 PM', '1:00 AM (next day)'])
  })
  it('writes leave times into GOING comments only', () => {
    const d = upgradeCarpoolData({ v: 2, going: { onCampus: [car('d', 4, { comment: 'bring tarp' })], offCampus: [], diy: [] }, back: { onCampus: [car('d')], offCampus: [], diy: [] } }, {})
    const out = withLeaveTimes(d, { d: h(9) })
    expect(out.going.onCampus[0].comment).toBe('Leaves 9:00 AM · bring tarp')
    expect(out.back.onCampus[0].comment).toBeUndefined()
  })
})

describe('optimizeCarpool with leave times', () => {
  it('groups late people together even when they live next to an early driver', () => {
    // Location alone pairs e1+l1 with E and e2+l2 with L.
    const riders = roster(at('E'), at('L', 0.03), at('e1'), at('l1', 0.001), at('e2', 0.03), at('l2', 0.031))
    const earliest = { E: h(9), e1: h(9), e2: h(9), L: h(15), l1: h(15), l2: h(15) }
    const { cars, unassigned } = optimizeCarpool([car('E'), car('L')], riders, dest, none, { timing: { earliest } })
    expect(unassigned).toEqual([])
    expect(cars.find((c) => c.driverId === 'E')!.passengerIds.sort()).toEqual(['e1', 'e2'])
    expect(cars.find((c) => c.driverId === 'L')!.passengerIds.sort()).toEqual(['l1', 'l2'])
  })
  it('respects seats, and never touches locked cars', () => {
    const riders = roster(at('E'), at('L'), at('a'), at('b'), at('c'))
    const locked = car('L', 3, { locked: true, passengerIds: ['a'] })
    const { cars, unassigned } = optimizeCarpool([car('E', 2), locked], riders, dest, none, { timing: { earliest: { E: h(9), L: h(15), a: h(9), b: h(9), c: h(9) } } })
    expect(cars.find((c) => c.driverId === 'L')!.passengerIds).toEqual(['a'])
    expect(cars.find((c) => c.driverId === 'E')!.passengerIds).toHaveLength(1)
    expect(unassigned).toHaveLength(1)
  })
  it('seats people with no time given', () => {
    const { unassigned } = optimizeCarpool([car('E')], roster(at('E'), at('a')), dest, none, { timing: { earliest: { E: h(9) } } })
    expect(unassigned).toEqual([])
  })
  it('keeps a late person out of the slower car that would miss the latest arrival', () => {
    const riders = roster(at('near'), at('far', -0.5), at('late'))
    const earliest = { near: h(18), far: h(18), late: h(18) }
    const { cars } = optimizeCarpool([car('far', 2), car('near', 2)], riders, dest, none, { timing: { earliest, arriveBy: h(20) } })
    expect(withRider(cars, 'late')).toBe('near')
  })
  it("doesn't reward arriving before check-in", () => {
    // Both cars get there before 4 PM whichever way they're grouped, so distance decides.
    const riders = roster(at('A'), at('B', 0.2), at('a'), at('b', 0.2))
    const earliest = { A: h(7), a: h(9), B: h(9), b: h(7) }
    const { cars } = optimizeCarpool([car('A', 2), car('B', 2)], riders, dest, none, { timing: { earliest, arriveFrom: h(16) } })
    expect(withRider(cars, 'a')).toBe('A')
    expect(withRider(cars, 'b')).toBe('B')
  })
  it('never seats anyone twice or loses anyone (with and without times)', () => {
    let x = 7
    const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647
    for (let k = 0; k < 60; k++) {
      const ds = Array.from({ length: 4 }, (_, i) => at(`d${i}`, rnd() / 5)), ps = Array.from({ length: 12 }, (_, i) => at(`p${i}`, Math.floor(rnd() * 6) / 30))
      const earliest = Object.fromEntries([...ds, ...ps].map((r) => [r.id, h(8 + Math.floor(rnd() * 9))]))
      for (const timing of [undefined, { earliest, arriveFrom: h(16), arriveBy: h(21) }]) {
        const { cars, unassigned } = optimizeCarpool(ds.map((d) => car(d.id, 5)), roster(...ds, ...ps), dest, none, { timing })
        expect([...cars.flatMap((c) => c.passengerIds), ...unassigned].sort()).toEqual(ps.map((p) => p.id).sort())
        expect(cars.every((c) => c.passengerIds.length <= 4)).toBe(true)
      }
    }
  })
  it('fills a car only up to the stop limit it is given', () => {
    const riders = roster(at('D'), ...[1, 2, 3, 4].map((i) => at(`p${i}`, i / 50)))
    const run = (hardStopCap?: number) => optimizeCarpool([car('D', 5)], riders, dest, none, { hardStopCap }).unassigned.length
    expect([run(), run(4), run(1)]).toEqual([1, 0, 3])
  })
  it('keeps a layout\'s stop limit when it is saved, and drops nonsense', () => {
    expect(upgradeCarpoolData({ v: 2, maxStops: 4 }, {}).maxStops).toBe(4)
    expect(upgradeCarpoolData({ v: 2, maxStops: 99 }, {}).maxStops).toBeUndefined()
  })
})
