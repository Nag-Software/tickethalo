import { describe, expect, it } from 'vitest'
import { EMPTY_REVIEW, autoBookable } from '@/lib/club-artist-profile'

// Gjester står på klubbens liste for å bookes for hånd. Auto-bookeren tar
// dem bare med på et show de selv har søkt på (migrasjon 103).
describe('guest comedians in automatic booking', () => {
  it('always includes a regular comedian', () => {
    expect(autoBookable(EMPTY_REVIEW, false)).toBe(true)
    expect(autoBookable({ booking_type: 'regular' }, true)).toBe(true)
  })

  it('leaves a guest out unless they applied for the show', () => {
    expect(autoBookable({ booking_type: 'guest' }, false)).toBe(false)
    expect(autoBookable({ booking_type: 'guest' }, true)).toBe(true)
  })
})
