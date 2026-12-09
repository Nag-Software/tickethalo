import { describe, expect, it } from 'vitest'
import { canHoldOffer, poolExclusion } from '@/lib/booking-pool'

// Gjester står på klubbens liste for å bookes for hånd. Auto-bookeren tar
// dem bare med på et show de selv har søkt på (migrasjon 103). En søker som
// ikke står på lista, må klubben godkjenne først.
const base = { approved: true, onRoster: true, booking_type: 'regular' as const, applied: false }

describe('who the automatic booking may offer a show', () => {
  it('always includes a regular comedian on the roster', () => {
    expect(poolExclusion(base)).toBeNull()
    expect(poolExclusion({ ...base, applied: true })).toBeNull()
  })

  it('leaves a guest out unless they applied for the show', () => {
    expect(poolExclusion({ ...base, booking_type: 'guest' })).toBe('guest')
    expect(poolExclusion({ ...base, booking_type: 'guest', applied: true })).toBeNull()
  })

  // Søknaden blir `accepted` når tilbudet går ut, så gjesten er ikke lenger
  // søker. Tilbudet skal bli stående til hen svarer.
  it('lets a guest keep an offer that is already out', () => {
    const guest = { ...base, booking_type: 'guest' as const }
    expect(poolExclusion(guest)).toBe('guest')
    expect(canHoldOffer(guest)).toBe(true)
  })

  it('withdraws offers from comedians who left the roster or lost approval', () => {
    expect(canHoldOffer({ ...base, onRoster: false })).toBe(false)
    expect(canHoldOffer({ ...base, approved: false })).toBe(false)
  })

  it('waits for the club to approve an applicant who is not on the roster', () => {
    expect(poolExclusion({ ...base, onRoster: false, applied: true })).toBe('needs_approval')
  })
})
