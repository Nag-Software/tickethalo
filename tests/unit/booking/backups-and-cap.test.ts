import { describe, expect, it } from 'vitest'
import { allocateBackups, BACKUP_LIST_SIZE } from '@/lib/booking-rules'
import { atOpenOfferCap } from '@/lib/booking-pool'

/**
 * ClickUp «Auto-booking» og «Line Up fane»: høyst fem reserver per plass,
 * og samme navn står ikke på to plasser sine lister. Taket på åpne tilbud
 * per komiker er sikkerhetsnettet når flere show bookes samtidig.
 */

function spot(requirementId: string, lineupPosition: number, order: string[]) {
  return { requirementId, lineupPosition, candidateCount: order.length, order }
}

describe('allocateBackups', () => {
  it('lists each comedian on one spot only, at most five per spot', () => {
    const everyone = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l']
    const result = allocateBackups([spot('host', 1, everyone), spot('middle', 2, everyone)], new Set())
    const host = result.get('host')!
    const middle = result.get('middle')!
    expect(host.length).toBe(BACKUP_LIST_SIZE)
    expect(middle.length).toBe(BACKUP_LIST_SIZE)
    expect(host.filter((id) => middle.includes(id))).toEqual([])
  })

  it('skips those who already get an offer now', () => {
    const result = allocateBackups([spot('host', 1, ['a', 'b', 'c'])], new Set(['a']))
    expect(result.get('host')).toEqual(['b', 'c'])
  })

  it('lets the scarcer spot pick first', () => {
    const result = allocateBackups(
      [spot('host', 1, ['a', 'b', 'c', 'd']), spot('middle', 2, ['a'])],
      new Set(),
    )
    expect(result.get('middle')).toEqual(['a'])
    expect(result.get('host')).not.toContain('a')
  })

  it('keeps a comedian the booker added on the spot they chose', () => {
    const result = allocateBackups(
      [spot('host', 1, ['a']), spot('middle', 2, ['a', 'b'])],
      new Set(),
      { pinned: new Map([['a', 'middle']]) },
    )
    expect(result.get('middle')).toContain('a')
    expect(result.get('host')).toEqual([])
  })
})

describe('atOpenOfferCap', () => {
  it('stops new offers at the cap, and 0 turns the cap off', () => {
    expect(atOpenOfferCap({ openClubOffers: 1 }, { max_open_offers_per_comedian: 2 })).toBe(false)
    expect(atOpenOfferCap({ openClubOffers: 2 }, { max_open_offers_per_comedian: 2 })).toBe(true)
    expect(atOpenOfferCap({ openClubOffers: 9 }, { max_open_offers_per_comedian: 0 })).toBe(false)
    expect(atOpenOfferCap({}, { max_open_offers_per_comedian: 1 })).toBe(false)
  })
})
