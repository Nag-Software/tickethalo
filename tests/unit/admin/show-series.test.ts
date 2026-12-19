import { describe, expect, it } from 'vitest'
import { monthOffset, showDates, showSlugBase } from '@/lib/show-series'
import { dashboardMail, needsEmail, reviewMail } from '@/lib/email/booker-notices'
import type { AttentionAlert } from '@/lib/booking-attention'

function dates(mode: string, count = 3, first = '2028-01-31') {
  const form = new FormData()
  form.set('date', first)
  form.set('repeat', mode)
  form.set('count', String(count))
  return form
}

describe('show series', () => {
  it('returns to the original day after a short month', () => {
    expect(showDates(dates('monthly'))).toEqual(['2028-01-31', '2028-02-29', '2028-03-31'])
    expect(monthOffset('2027-03-31', -1)).toBe('2027-02-28')
  })
  it('keeps the weekday across DST', () => {
    expect(showDates(dates('weekly', 2, '2027-03-26'))).toEqual(['2027-03-26', '2027-04-02'])
  })
  it('deduplicates explicit dates', () => {
    const form = dates('custom')
    for (const date of ['2028-02-03', '2028-02-03', '2028-01-31']) form.append('extra_date', date)
    expect(showDates(form)).toEqual(['2028-01-31', '2028-02-03'])
  })
  it('validates before writing drafts', () => {
    expect(() => showDates(dates('weekly', 53))).toThrow()
    expect(() => showDates(dates('once', 1, '2027-02-29'))).toThrow()
    expect(() => showDates(dates('custom'))).toThrow()
  })
  it('formats the title and club city', () => {
    expect(showSlugBase('Backstage Friday!', 'Stavanger')).toBe('backstage-friday-stavanger')
    expect(showSlugBase('Ærlig & rå', 'Tromsø')).toBe('aerlig-ra-tromso')
  })
})

describe('booker mail', () => {
  const alert: AttentionAlert = {
    id: 'a', level: 'critical', showId: '1', showTitle: '<Show>', showDate: '2027-02-01',
    message: 'Unfilled', action: 'Review', spot: null, href: '/admin-app/shows/1?tab=lineup',
  }
  it('emails only the top two categories and links to the affected show', () => {
    expect((['critical', 'warning', 'followup', 'review'] as const).map(level => needsEmail({ ...alert, level }))).toEqual([true, true, false, false])
    const mail = dashboardMail([alert])
    expect(mail.html).toContain('&lt;Show&gt;')
    expect(mail.text).toContain(alert.href)
  })
  it('invites the booker to review without approving', () => {
    const mail = reviewMail({ id: '1', title: 'Friday', date: '2027-02-01' }, 'Kari Hansen')
    expect(mail.subject).toBe('Your next line-up is ready for review')
    expect(mail.text).toContain('Hi Kari,')
    expect(mail.text).toContain('/admin-app/shows/1?tab=lineup')
  })
})
