import { describe, expect, it } from 'vitest'
import { computeDriverStats, computePairStats, drivesByEvent, gasPayouts, type Trip } from './stats'

const trip = (driverId: string, passengerIds: string[], distanceKm = 10, durationMin = 20): Trip => ({
  driverId, passengerIds, distanceKm, durationMin,
})

describe('computeDriverStats', () => {
  it('accumulates times/miles/minutes across trips', () => {
    const stats = computeDriverStats([
      trip('d1', ['p1', 'p2'], 10, 20),
      trip('d1', ['p1'], 5, 10),
      trip('d2', ['p3'], 3, 6),
    ])
    expect(stats.d1).toEqual({ timesDriven: 2, milesDriven: 15, minutesDriven: 30 })
    expect(stats.d2).toEqual({ timesDriven: 1, milesDriven: 3, minutesDriven: 6 })
  })

  it('counts a driver with an empty car (and an unmeasured 0 km drive)', () => {
    const stats = computeDriverStats([trip('d1', []), trip('d1', ['p1'], 0, 0)])
    expect(stats.d1).toEqual({ timesDriven: 2, milesDriven: 10, minutesDriven: 20 })
  })
})

describe('computePairStats', () => {
  it('counts driver-passenger and passenger-passenger pairs, deduped and order-independent', () => {
    const pairs = computePairStats([trip('d1', ['p1', 'p2'], 10, 20)])
    const byPair = Object.fromEntries(pairs.map((p) => [`${p.a}-${p.b}`, p]))
    expect(Object.keys(byPair).sort()).toEqual(['d1-p1', 'd1-p2', 'p1-p2'])
    expect(byPair['d1-p1']).toEqual({ a: 'd1', b: 'p1', timesTogether: 1, minutesTogether: 20 })
  })

  it('accumulates across multiple trips together', () => {
    const pairs = computePairStats([trip('d1', ['p1'], 10, 20), trip('d1', ['p1'], 5, 15)])
    expect(pairs).toEqual([{ a: 'd1', b: 'p1', timesTogether: 2, minutesTogether: 35 }])
  })

  it('is a no-op for a driver-only trip', () => {
    expect(computePairStats([trip('d1', [])])).toEqual([])
  })
})

describe('drivesByEvent', () => {
  const trips = [
    { eventId: 'e1', driverId: 'a', passengerIds: ['x'], distanceKm: 5, durationMin: 10 },
    { eventId: 'e1', driverId: 'a', passengerIds: ['y'], distanceKm: 5, durationMin: 10 }, // BACK the same day
    { eventId: 'e2', driverId: 'a', passengerIds: ['x', 'y'], distanceKm: 5, durationMin: 10 },
    { eventId: 'e2', driverId: 'a', passengerIds: [], distanceKm: 5, durationMin: 10 },   // empty car
    { eventId: 'e2', driverId: 'b', passengerIds: ['a'], distanceKm: 5, durationMin: 10 },
  ]
  it('counts drives per event, empty cars included', () => {
    expect(drivesByEvent(trips)).toEqual({ a: { e1: 2, e2: 2 }, b: { e2: 1 } })
  })
  it('adds up to timesDriven', () => {
    const stats = computeDriverStats(trips)
    for (const [driver, byEvent] of Object.entries(drivesByEvent(trips)))
      expect(Object.values(byEvent).reduce((n, c) => n + c, 0)).toBe(stats[driver].timesDriven)
  })
})

describe('gasPayouts', () => {
  const sum = (o: Record<string, number>) => Math.round(Object.values(o).reduce((s, v) => s + v, 0) * 100) / 100
  it('splits the fund by share of the total', () => {
    expect(gasPayouts({ a: 3, b: 1 }, 100)).toEqual({ a: 75, b: 25 })
  })
  it('adds up to the fund exactly, to the cent', () => {
    const p = gasPayouts({ a: 1, b: 1, c: 1 }, 100)
    expect(sum(p)).toBe(100)
    expect(Object.values(p).sort()).toEqual([33.33, 33.33, 33.34])
    expect(sum(gasPayouts({ a: 12.7, b: 3.14, c: 99.9, d: 0.4 }, 487.55))).toBe(487.55)
  })
  it('gives nothing without a fund or a total, and nothing to people at 0', () => {
    expect(gasPayouts({ a: 3 }, null)).toEqual({})
    expect(gasPayouts({ a: 3 }, 0)).toEqual({})
    expect(gasPayouts({ a: 0, b: 0 }, 100)).toEqual({})
    expect(gasPayouts({ a: 2, b: 0 }, 50)).toEqual({ a: 50 })
  })
})
