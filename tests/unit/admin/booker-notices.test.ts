import { expect, it, vi } from 'vitest'
import { sendBookerNotices } from '@/lib/booker-notices'

const mocks = vi.hoisted(() => ({ db: {} as unknown, send: vi.fn(), alerts: vi.fn(), queue: vi.fn() }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => mocks.db }))
vi.mock('@/lib/email/mailer', () => ({ sendPreparedEmail: mocks.send }))
vi.mock('@/lib/resend', () => ({ FROM_EMAIL: 'from@example.com', REPLY_TO_EMAIL: 'reply@example.com' }))
vi.mock('@/lib/booking-engine', () => ({ getLineupQueue: mocks.queue }))
vi.mock('@/lib/booking-attention-data', () => ({ loadBookingAttention: mocks.alerts }))

it('skips dismissed and previously sent alerts and requires a claim before sending', async () => {
  const notices = new Set(['dismissed', 'sent'])
  const items = ['dismissed', 'sent', 'new'].map(id => ({
    id, showId: 'a', showTitle: id, showDate: '2027-03-01', message: id, level: 'warning', href: '/admin-app/shows',
  }))
  mocks.alerts.mockResolvedValue(items)
  mocks.send.mockResolvedValue({ success: true })
  const profile = { id: 'p', email: 'test@example.com', full_name: 'Kim Doe' }
  const rows: Record<string, unknown[]> = {
    profiles: [profile], club_memberships: [{ profile_id: 'p', club_id: 'c' }], shows: [],
  }
  mocks.db = {
    from(table: string) {
      let keys: string[] = []
      let update: Record<string, string> | undefined
      const query = {
        select: () => query, eq: () => query, is: () => query, gt: () => query, lt: () => query,
        or: () => query, upsert: () => query,
        in: (_: string, values: string[]) => { keys = values; return query },
        update: (values: Record<string, string>) => { update = values; return query },
        then(resolve: (result: unknown) => void) {
          if (update?.sent_at) keys.forEach(key => notices.add(key))
          const ids = update ? keys.filter(key => !notices.has(key)) : [...notices]
          resolve({ data: rows[table] ?? ids.map(notice_key => ({ notice_key })) })
        },
      }
      return query
    },
  }
  expect(await sendBookerNotices()).toEqual({ sent: 1, failed: 0 })
  expect(await sendBookerNotices()).toEqual({ sent: 0, failed: 0 })
  expect(mocks.send).toHaveBeenCalledTimes(1)
  expect(mocks.send.mock.calls[0][1].text).not.toContain('dismissed')
  expect(mocks.send.mock.calls[0][1].text).toContain('new')
})
