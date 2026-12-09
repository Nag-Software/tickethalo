import { describe, expect, it } from 'vitest'
import { canWithdrawFromSpot, osloTime } from '@/lib/booking-schedule'

describe('osloTime', () => {
  it('reads the time in Oslo, winter and summer', () => {
    expect(new Date(osloTime('2026-01-15', '20:00')).toISOString()).toBe('2026-01-15T19:00:00.000Z')
    expect(new Date(osloTime('2026-07-15', '20:00:00')).toISOString()).toBe('2026-07-15T18:00:00.000Z')
  })

  it('uses midnight when the time is missing', () => {
    expect(new Date(osloTime('2026-01-15', null)).toISOString()).toBe('2026-01-14T23:00:00.000Z')
  })
})

describe('canWithdrawFromSpot', () => {
  const show = { date: '2026-03-13', start_time: '20:00' }

  it('allows it up to 48 hours before the show starts', () => {
    expect(canWithdrawFromSpot(show, new Date('2026-03-11T18:59:00Z'))).toBe(true)
    expect(canWithdrawFromSpot(show, new Date('2026-03-11T19:00:00Z'))).toBe(true)
  })

  it('refuses it inside the last 48 hours', () => {
    expect(canWithdrawFromSpot(show, new Date('2026-03-11T19:01:00Z'))).toBe(false)
    expect(canWithdrawFromSpot(show, new Date('2026-03-13T20:00:00Z'))).toBe(false)
  })

  it('counts from the start of the day when the time is missing', () => {
    const noTime = { date: '2026-03-13', start_time: null }
    expect(canWithdrawFromSpot(noTime, new Date('2026-03-10T23:00:00Z'))).toBe(true)
    expect(canWithdrawFromSpot(noTime, new Date('2026-03-11T00:00:00Z'))).toBe(false)
  })
})
