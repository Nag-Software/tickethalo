import { describe, expect, it } from 'vitest'
import {
  allocateWave,
  isEligibleForSpot,
  planOfferWave,
  spotOrder,
  waveEntries,
  type SpotQueue,
  type PlanCandidate,
  type WaveEntry,
  type WaveRequirement,
} from '@/lib/booking-rules'
import { sentTodayBySpot } from '@/lib/booking-schedule'
import { DEFAULT_BOOKING_SETTINGS } from '@/lib/booking-settings'

const settings = DEFAULT_BOOKING_SETTINGS
const now = new Date('2026-10-20T08:00:00Z')

function comedian(id: string, overrides: Partial<PlanCandidate> = {}): PlanCandidate {
  return {
    id,
    category: ['stand-up'],
    admin_energy_level: 'high',
    gender: 'woman',
    score: 5,
    clubBookingsInWindow: 0,
    lastClubBookingDate: null,
    unavailable: false,
    conflicted: false,
    ...overrides,
  }
}

function spot(id: string, overrides: Partial<WaveRequirement> = {}): WaveRequirement {
  return {
    id,
    role_name: 'Stand-up',
    energy_level: 'any',
    required_gender: 'any',
    min_skill: null,
    quantity: 1,
    lineup_position: 1,
    submissions_open: false,
    auto_started_at: now.toISOString(),
    ...overrides,
  }
}

function entry(req: WaveRequirement, pool: PlanCandidate[], overrides: Partial<WaveEntry<WaveRequirement>> = {}) {
  return {
    req,
    requirementId: req.id,
    lineupPosition: req.lineup_position,
    slotsNeeded: req.quantity,
    currentPendingOffers: 0,
    maxNewOffers: 2 * req.quantity,
    candidateCount: pool.length,
    ...overrides,
  }
}

const picks = (assignments: Array<{ candidate: PlanCandidate; req: WaveRequirement }>) =>
  assignments.map(({ candidate, req }) => `${req.id}:${candidate.id}`)

describe('which spots get offers now', () => {
  const pool = [comedian('a'), comedian('b'), comedian('c')]
  const base = {
    pool,
    involved: new Set<string>(),
    filled: new Map<string, number>(),
    pendingAuto: new Map<string, number>(),
    pendingManual: new Map<string, number>(),
    sentToday: new Map<string, number>(),
    settings,
  }

  it('gives an open seat two offers on day one', () => {
    const [row] = waveEntries({ ...base, requirements: [spot('s1')] })
    expect(row).toMatchObject({ requirementId: 's1', slotsNeeded: 1, maxNewOffers: 2, candidateCount: 3 })
  })

  it('respects the configured opening limit even with a long deadline warning window', () => {
    const input = {
      ...base, requirements: [spot('s1')],
      settings: { ...settings, offers_per_day: 3, offers_per_slot: 5, rush_days: 60 },
    }
    expect(waveEntries({ ...input, sentToday: new Map([['s1', 2]]) })[0].maxNewOffers).toBe(1)
    expect(waveEntries({ ...input, sentToday: new Map([['s1', 3]]) })).toEqual([])
    expect(waveEntries({ ...input, pendingManual: new Map([['s1', 1]]) })).toEqual([])
  })

  it('never catches up missed days or exceeds either limit', () => {
    const input = {
      ...base, requirements: [spot('s1', { auto_started_at: '2026-09-01T00:00:00Z' })],
      settings: { ...settings, offers_per_day: 1, offers_per_slot: 5 },
    }
    expect(waveEntries(input)[0].maxNewOffers).toBe(1)
    expect(waveEntries({ ...input, sentToday: new Map([['s1', 1]]) })).toEqual([])
    expect(waveEntries({ ...input, pendingAuto: new Map([['s1', 5]]) })).toEqual([])
  })

  it('replaces same-day declines once per vacancy, even after several refusals', () => {
    const offer = { auto_sent_requirement_id: 's1', sent_at: now.toISOString(), status: 'declined' }
    const input = {
      ...base, requirements: [spot('s1')],
      settings: { ...settings, offers_per_day: 1, offers_per_slot: 5 },
      involved: new Set(['a', 'b']),
      sentToday: sentTodayBySpot([offer, offer], now),
      pendingAuto: new Map([['s1', 4]]),
    }
    const entries = waveEntries(input)
    expect(entries[0].maxNewOffers).toBe(1)
    expect(picks(planOfferWave({ ...input, entries }))).toEqual(['s1:c'])
    const sentToday = sentTodayBySpot([offer, offer, { ...offer, status: 'sent' }], now)
    expect(waveEntries({ ...input, sentToday })).toEqual([])
    expect(waveEntries({ ...input, pendingAuto: new Map([['s1', 5]]) })).toEqual([])
  })

  it('leaves spots not started and filled spots alone', () => {
    const rows = waveEntries({
      ...base,
      requirements: [
        spot('not-started', { auto_started_at: null }),
        spot('filled'),
      ],
      filled: new Map([['filled', 1]]),
    })
    expect(rows).toEqual([])
  })

  // Søkerne først er fast regel (migrasjon 102): en startet plass som er
  // åpen for søknader, får tilbud som de andre.
  it('offers on a started spot that is open for submissions', () => {
    const rows = waveEntries({ ...base, requirements: [spot('open', { submissions_open: true })] })
    expect(rows.map((row) => row.req.id)).toEqual(['open'])
  })

  it('counts only the candidates who meet the skill level', () => {
    const [row] = waveEntries({
      ...base,
      pool: [comedian('weak', { score: 2 }), comedian('ok', { score: 5 }), comedian('strong', { score: 9 })],
      requirements: [spot('s1', { min_skill: 3 })],
    })
    expect(row.candidateCount).toBe(2)
  })
})

describe('the wave', () => {
  it('ranks by points within a spot', () => {
    const pool = [comedian('low', { score: 4 }), comedian('top', { score: 9 }), comedian('mid', { score: 6 })]
    const req = spot('s1')
    const result = planOfferWave({ entries: [entry(req, pool)], pool, involved: new Set(), settings })
    expect(picks(result)).toEqual(['s1:top', 's1:mid'])
  })

  it('lets the scarcest spot pick first, so the only host is not spent on stand-up', () => {
    const allRounder = comedian('a', { category: ['konferansier', 'stand-up'], score: 9 })
    const pool = [allRounder, comedian('b', { score: 8 }), comedian('c', { score: 7 })]
    const host = spot('host', { role_name: 'Host', lineup_position: 2 })
    const standUp = spot('standup', { lineup_position: 1 })

    const result = planOfferWave({
      entries: [entry(standUp, pool, { candidateCount: 3 }), entry(host, pool, { candidateCount: 1 })],
      pool,
      involved: new Set(),
      settings,
    })

    expect(picks(result)).toEqual(['host:a', 'standup:b', 'standup:c'])
  })

  it('deals the offers out in rounds, so one spot does not empty the list', () => {
    const pool = ['a', 'b', 'c', 'd'].map((id, index) => comedian(id, { score: 9 - index }))
    const first = spot('first', { lineup_position: 1 })
    const second = spot('second', { lineup_position: 2 })

    const result = planOfferWave({
      entries: [entry(first, pool), entry(second, pool)],
      pool,
      involved: new Set(),
      settings,
    })

    expect(picks(result)).toEqual(['first:a', 'second:b', 'first:c', 'second:d'])
  })

  it('skips the involved, the unavailable, the double-booked and those below the skill level', () => {
    const pool = [
      comedian('involved', { score: 10 }),
      comedian('busy', { score: 10, unavailable: true }),
      comedian('elsewhere', { score: 10, conflicted: true }),
      comedian('weak', { score: 3 }),
      comedian('ok', { score: 5 }),
    ]
    const req = spot('s1', { min_skill: 3 })
    const result = planOfferWave({ entries: [entry(req, pool)], pool, involved: new Set(['involved']), settings })
    expect(picks(result)).toEqual(['s1:ok'])
  })

  it('sends nothing when no spot needs offers', () => {
    expect(planOfferWave({ entries: [], pool: [comedian('a')], involved: new Set(), settings })).toEqual([])
  })
})

const queue = (order: string[], removed: string[] = []): SpotQueue => ({ order, removed: new Set(removed) })

describe('the booker’s queue', () => {
  const pool = ['a', 'b', 'c', 'd', 'e'].map((id, index) => comedian(id, { score: 9 - index }))
  const req = spot('s1')

  it('is exactly the engine’s ranking when the booker has not set one', () => {
    const plain = planOfferWave({ entries: [entry(req, pool)], pool, involved: new Set(), settings })
    const empty = planOfferWave({ entries: [entry(req, pool)], pool, involved: new Set(), settings, queues: new Map() })
    expect(picks(plain)).toEqual(['s1:a', 's1:b'])
    expect(picks(empty)).toEqual(picks(plain))
  })

  it('asks the comedians in the booker’s order, not by points', () => {
    const result = planOfferWave({
      entries: [entry(req, pool)],
      pool,
      involved: new Set(),
      settings,
      queues: new Map([['s1', queue(['d', 'c', 'a', 'b', 'e'])]]),
    })
    expect(picks(result)).toEqual(['s1:d', 's1:c'])
  })

  it('keeps following the queue in later waves, after the first ones have offers', () => {
    // Dag 2: d og c har tilbud ute (de er «involvert»), og bølgen gir to til.
    const result = planOfferWave({
      entries: [entry(req, pool)],
      pool,
      involved: new Set(['d', 'c']),
      settings,
      queues: new Map([['s1', queue(['d', 'c', 'e', 'b', 'a'])]]),
    })
    expect(picks(result)).toEqual(['s1:e', 's1:b'])
  })

  it('puts eligible comedians the booker has not placed after the queue, in the engine’s order', () => {
    const order = spotOrder(pool, queue(['e', 'c']), settings).map((candidate) => candidate.id)
    expect(order).toEqual(['e', 'c', 'a', 'b', 'd'])
  })

  it('never offers the spot to someone the booker removed, and does not count them', () => {
    const queues = new Map([['s1', queue(['a', 'b', 'c'], ['a', 'b'])]])
    const result = planOfferWave({ entries: [entry(req, pool)], pool, involved: new Set(), settings, queues })
    expect(picks(result)).toEqual(['s1:c', 's1:d'])

    const [row] = waveEntries({
      requirements: [req],
      pool,
      involved: new Set(),
      filled: new Map(),
      pendingAuto: new Map(),
      pendingManual: new Map(),
      sentToday: new Map<string, number>(),
      settings,
      queues,
    })
    expect(row.candidateCount).toBe(3)
  })

  it('skips a queued comedian who has become unavailable since', () => {
    const busyPool = pool.map((candidate) => candidate.id === 'd' ? { ...candidate, unavailable: true } : candidate)
    const result = planOfferWave({
      entries: [entry(req, busyPool)],
      pool: busyPool,
      involved: new Set(),
      settings,
      queues: new Map([['s1', queue(['d', 'c', 'e'])]]),
    })
    expect(picks(result)).toEqual(['s1:c', 's1:e'])
  })

  it('gives a comedian first in two queues to the scarcer spot, and moves the other on', () => {
    const host = spot('host', { role_name: 'Host', lineup_position: 2 })
    const hostPool = pool.map((candidate) =>
      candidate.id === 'a' || candidate.id === 'b' ? { ...candidate, category: ['konferansier', 'stand-up'] as PlanCandidate['category'] } : candidate,
    )
    const result = planOfferWave({
      entries: [entry(req, hostPool, { candidateCount: 5 }), entry(host, hostPool, { candidateCount: 2 })],
      pool: hostPool,
      involved: new Set(),
      settings,
      queues: new Map([['s1', queue(['a', 'c', 'd'])], ['host', queue(['a', 'b'])]]),
    })
    // Host har færrest kandidater og velger først: a går dit. Stand-up går videre til c.
    expect(picks(result)).toEqual(['host:a', 's1:c', 'host:b', 's1:d'])
  })
})

describe('allocating a wave from ids alone', () => {
  it('gives the same result as the full plan, so the dialog and the engine agree', () => {
    const pool = ['a', 'b', 'c', 'd'].map((id, index) => comedian(id, { score: 9 - index }))
    const first = spot('first', { lineup_position: 1 })
    const second = spot('second', { lineup_position: 2 })
    const queues = new Map([['second', queue(['d', 'a'])]])

    const plan = planOfferWave({ entries: [entry(first, pool), entry(second, pool)], pool, involved: new Set(), settings, queues })
    const allocation = allocateWave([
      { requirementId: 'first', lineupPosition: 1, candidateCount: 4, slotsNeeded: 1, maxNewOffers: 2, order: spotOrder(pool, undefined, settings).map((c) => c.id) },
      { requirementId: 'second', lineupPosition: 2, candidateCount: 4, slotsNeeded: 1, maxNewOffers: 2, order: spotOrder(pool, queues.get('second'), settings).map((c) => c.id) },
    ])

    expect(allocation.map(({ requirementId, artistId }) => `${requirementId}:${artistId}`)).toEqual(picks(plan))
  })

  it('never hands out someone who is already involved', () => {
    const allocation = allocateWave(
      [{ requirementId: 's', lineupPosition: 1, candidateCount: 3, slotsNeeded: 1, maxNewOffers: 2, order: ['a', 'b', 'c'] }],
      new Set(['a']),
    )
    expect(allocation.map((row) => row.artistId)).toEqual(['b', 'c'])
  })
})

describe('a spot the booker just took a comedian off', () => {
  const pool = [comedian('removed', { score: 9 }), comedian('b', { score: 8 }), comedian('c', { score: 7 })]
  const base = {
    pool,
    involved: new Set<string>(),
    filled: new Map<string, number>(),
    pendingAuto: new Map<string, number>(),
    pendingManual: new Map<string, number>(),
    sentToday: new Map<string, number>(),
    settings,
  }

  it('sends nothing while it waits for the booker to choose', () => {
    const paused = spot('s1', { rebook_paused_at: now.toISOString() })
    expect(waveEntries({ ...base, requirements: [paused] })).toEqual([])
  })

  it('stays paused on the daily run too, days later', () => {
    const paused = spot('s1', { rebook_paused_at: now.toISOString() })
    expect(waveEntries({ ...base, requirements: [{ ...paused, auto_started_at: '2026-10-17T08:00:00Z' }] })).toEqual([])
  })

  it('gets offers again on «Auto-book new», starting from day one', () => {
    const resumed = spot('s1', { rebook_paused_at: null, auto_started_at: now.toISOString() })
    const [row] = waveEntries({ ...base, requirements: [resumed] })
    expect(row).toMatchObject({ requirementId: 's1', maxNewOffers: 2 })
  })

  it('never offers the show to the comedian who was removed', () => {
    const req = spot('s1')
    // `show_artist_booking_exclusions` havner i `involved` — se `loadShowPlan`.
    const involved = new Set(['removed'])
    const result = planOfferWave({ entries: [entry(req, pool)], pool, involved, settings })
    expect(picks(result)).toEqual(['s1:b', 's1:c'])
  })

  it('keeps the removed comedian out of the queue the booker reviews', () => {
    const req = spot('s1')
    const involved = new Set(['removed'])
    const eligible = pool.filter((candidate) => isEligibleForSpot(candidate, req, involved))
    expect(spotOrder(eligible, undefined, settings).map((candidate) => candidate.id)).toEqual(['b', 'c'])
  })
})
