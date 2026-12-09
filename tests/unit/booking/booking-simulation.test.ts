import { describe, expect, it } from 'vitest'
import { DEFAULT_BOOKING_SETTINGS } from '@/lib/booking-settings'
import { poolExclusion, toCandidate, type PoolComedian } from '@/lib/booking-pool'
import { offerWaves, simulateSeason, simulateSpot, type SimSpot } from '@/lib/booking-simulation'

const settings = DEFAULT_BOOKING_SETTINGS
const show = { id: 'show-1', date: '2027-03-12', start_time: '20:00' }
const spot: SimSpot = { role_name: 'Middle / Feature', energy_level: 'any', required_gender: 'any', min_skill: null, quantity: 1 }

function comedian(id: string, overrides: Partial<PoolComedian> = {}): PoolComedian {
  return {
    id,
    email: `${id}@example.com`,
    full_name: id,
    stage_name: null,
    profile_image_url: null,
    gender: null,
    category: ['stand-up'],
    admin_energy_level: null,
    score: 5,
    skill_override: null,
    booking_type: 'regular',
    approved: true,
    onRoster: true,
    applied: false,
    unavailable: false,
    sameDayBookings: [],
    clubBookings: [],
    ...overrides,
  }
}

const ids = (rows: Array<{ comedian: PoolComedian }>) => rows.map((row) => row.comedian.id)

describe('the comedian pool', () => {
  it('leaves out the same comedians the engine leaves out', () => {
    expect(poolExclusion(comedian('a'))).toBeNull()
    expect(poolExclusion(comedian('a', { approved: false }))).toBe('not_approved')
    // En søker utenfor lista må godkjennes før motoren tar hen med.
    expect(poolExclusion(comedian('a', { onRoster: false, applied: true }))).toBe('needs_approval')
    expect(poolExclusion(comedian('a', { onRoster: true, applied: true }))).toBeNull()
    expect(poolExclusion(comedian('a', { booking_type: 'guest' }))).toBe('guest')
    expect(poolExclusion(comedian('a', { booking_type: 'guest', applied: true }))).toBeNull()
  })

  it('counts club bookings in the rotation window, and not this show', () => {
    const busy = comedian('busy', {
      clubBookings: [
        { show_id: 'show-1', date: '2027-03-12' },
        { show_id: 'x', date: '2027-03-01' },
        { show_id: 'y', date: '2027-01-01' },
      ],
    })
    const candidate = toCandidate(busy, show, settings)
    expect(candidate.clubBookingsInWindow).toBe(1)
    expect(candidate.lastClubBookingDate).toBe('2027-03-01')
    expect(toCandidate(busy, show, { ...settings, rotation_window_days: 90 }).clubBookingsInWindow).toBe(2)
  })
})

describe('simulating one spot', () => {
  const pool = [
    comedian('six', { skill_override: 6 }),
    comedian('auto-high', { score: 8.3 }),
    comedian('unrated'),
    comedian('guest', { booking_type: 'guest', score: 10 }),
    comedian('host', { category: ['konferansier'] }),
    comedian('busy-date', { unavailable: true }),
  ]

  it('ranks by skill level and explains who fell out on which rule', () => {
    const result = simulateSpot(pool, show, spot, { settings })
    expect(ids(result.ranked)).toEqual(['six', 'auto-high', 'unrated'])
    expect(result.ranked.map((row) => row.level)).toEqual([6, 5, 3])
    expect(Object.fromEntries(result.excluded.map((row) => [row.comedian.id, row.rule]))).toEqual({
      guest: 'guest',
      host: 'role',
      'busy-date': 'unavailable',
    })
    expect(result.funnel.find((row) => row.rule === 'role')).toMatchObject({ before: 4, removed: 1 })
  })

  it('keeps only the comedians at or above the minimum skill level', () => {
    const result = simulateSpot(pool, show, { ...spot, min_skill: 5 }, { settings })
    expect(ids(result.ranked)).toEqual(['six', 'auto-high'])
  })

  it('lets a rule be switched off in the simulation', () => {
    const result = simulateSpot(pool, show, spot, { settings, disabledRules: new Set(['guest', 'role']) })
    expect(ids(result.ranked)).toEqual(['guest', 'six', 'auto-high', 'host', 'unrated'])
  })

  it('puts applicants first, unless switched off', () => {
    const withApplicant = [...pool, comedian('applicant', { applied: true, score: 2 })]
    expect(ids(simulateSpot(withApplicant, show, spot, { settings }).ranked)[0]).toBe('applicant')
    const off = simulateSpot(withApplicant, show, spot, { settings, priority: { skill: true, rotation: true, applicantsFirst: false } })
    expect(ids(off.ranked).at(-1)).toBe('applicant')
  })

  it('breaks the points into skill and rotation', () => {
    const busy = comedian('busy', { score: 8, clubBookings: [{ show_id: 'x', date: '2027-03-05' }, { show_id: 'y', date: '2027-03-06' }] })
    const [row] = simulateSpot([busy], show, spot, { settings }).ranked
    expect(row).toMatchObject({ skillPoints: 80, rotationPoints: 20, points: 60 })
  })
})

describe('offer waves', () => {
  it('steps up by offers per day until the cap', () => {
    const order = Array.from({ length: 30 }, (_, index) => `c${index}`)
    const waves = offerWaves(order, 1, { ...settings, offers_per_day: 2, offers_per_slot: 5 })
    expect(waves.map((wave) => wave.offersOut)).toEqual([2, 4, 5])
    expect(waves[0].newIds).toEqual(['c0', 'c1'])
  })
})

describe('a season of shows', () => {
  const pool = [comedian('a', { score: 9 }), comedian('b', { score: 8.5 }), comedian('c', { score: 8 }), comedian('d', { score: 5 })]

  it('spreads the evenings with rotation, and gives them all to the best without it', () => {
    const season = (rotation: boolean) => simulateSeason(pool, show, spot, {
      settings,
      priority: { skill: true, rotation, applicantsFirst: true },
      shows: 8,
      everyDays: 7,
    })
    const withRotation = season(true)
    const without = season(false)
    expect(without.counts[0]).toMatchObject({ bookings: 8 })
    expect(withRotation.counts[0].bookings).toBeLessThan(8)
    expect(withRotation.inequality).toBeLessThan(without.inequality)
  })
})
