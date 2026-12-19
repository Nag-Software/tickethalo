import { expect, it, vi } from 'vitest'
import { fakeQueryDb } from '../booking/fake-query-db'
import { stopSalesBeforeDeletion } from '@/lib/show-sales'

const mocks = vi.hoisted(() => ({ db: null as unknown, list: vi.fn(), expire: vi.fn() }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => mocks.db }))
vi.mock('@/lib/stripe', () => ({ stripe: { checkout: { sessions: { list: mocks.list, expire: mocks.expire } } } }))

it('closes sales first and limits Stripe waits to the affected show', async () => {
  const { db, queries } = fakeQueryDb({
    shows: q => ({ data: q.write ? [{ id: 'one' }] : { status: 'published', club_id: 'club' } }),
    clubs: () => ({ data: { stripe_account_id: 'acct' } }),
  })
  mocks.db = db
  mocks.list.mockReturnValue([
    { id: 'a', metadata: { show_id: 'one' } },
    { id: 'b', metadata: { show_id: 'two' } },
  ])
  expect(await stopSalesBeforeDeletion('one', 'user')).toEqual({ salesStopped: true })
  expect(queries[1].values).toMatchObject({ ticket_sales_closed_by: 'user' })
  expect(mocks.expire).toHaveBeenCalledTimes(1)
  expect(mocks.expire).toHaveBeenCalledWith('a', {}, expect.objectContaining({ maxNetworkRetries: 0, timeout: expect.any(Number) }))
})

it('skips Stripe for a draft', async () => {
  vi.clearAllMocks()
  mocks.db = fakeQueryDb({ shows: () => ({ data: { status: 'draft' } }) }).db
  expect(await stopSalesBeforeDeletion('one', 'user')).toEqual({ salesStopped: false })
  expect(mocks.list).not.toHaveBeenCalled()
})
