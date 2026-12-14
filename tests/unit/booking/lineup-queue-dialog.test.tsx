import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { LineupQueue, QueueComedian } from '@/lib/booking-engine'

/**
 * ClickUp 1an2gnpzucr: «Rydde i UI på auto-booking».
 *
 * Bookeren skal se at ingen får to tilbud på samme show, se høyst fem i køen,
 * og den som står øverst, skal være den sidepanelet sier blir spurt først.
 */

const queue = vi.hoisted(() => ({ value: null as unknown }))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
}))
vi.mock('@/app/admin-app/(protected)/shows/actions', () => ({
  getLineupQueueAction: vi.fn(async () => queue.value),
  saveLineupQueueAction: vi.fn(),
  startBookingAction: vi.fn(),
  setRequirementLockedAction: vi.fn(),
  sendOfferToArtistAction: vi.fn(),
}))
vi.mock('@/lib/actions/submissions', () => ({
  setSubmissionsAudienceAction: vi.fn(),
  setSubmissionsDeadlineAction: vi.fn(),
}))

const { LineupQueueDialog } = await import('@/app/admin-app/(protected)/shows/[id]/lineup-queue-dialog')

function comedian(name: string): QueueComedian {
  return {
    artistId: name.toLowerCase(),
    name,
    initials: name.slice(0, 2).toUpperCase(),
    imageUrl: null,
    skillLevel: 3,
    lastClubBookingDate: null,
  }
}

const hostQueue = ['Ida', 'Bo', 'Cy', 'Dan', 'Eva', 'Fay', 'Gus'].map(comedian)

function spot(overrides: Partial<Extract<LineupQueue, { ok: true }>['spots'][number]>) {
  return {
    requirementId: 'r',
    position: 1,
    roleName: 'Host',
    minSkillLevel: null,
    durationMinutes: 10,
    matchCount: 7,
    note: null,
    slotsNeeded: 1,
    nowCount: 1,
    tomorrowCount: 1,
    queue: [],
    asked: [],
    addable: [],
    locked: false,
    ...overrides,
  }
}

queue.value = {
  ok: true,
  show: { date: '2026-12-02', venue: 'Club', lineupDeadline: '2026-11-25', started: false },
  rush: false,
  excluded: [],
  spots: [
    spot({ requirementId: 'host', position: 1, roleName: 'Host', queue: hostQueue }),
    // Færre kandidater: Middle velger først og tar Ida.
    spot({ requirementId: 'middle', position: 2, roleName: 'Middle', queue: [comedian('Ida'), comedian('Bo')] }),
  ],
} satisfies LineupQueue

describe('review your line-up', () => {
  it('shows who gets an offer now and the next two, and nothing about the allocation', async () => {
    render(<LineupQueueDialog showId="show-1" open onOpenChange={() => {}} mode="start" />)

    const list = await screen.findByRole('list', { name: 'Queue for Host' })

    // Bare dato og sted øverst (Tom, 2026-12-01).
    expect(screen.getByText(/ · Club$/)).toBeTruthy()
    expect(screen.queryByText(/Line-up deadline/)).toBeNull()
    const names = within(list).getAllByRole('listitem').map((item) => item.textContent ?? '')

    // Ida får tilbud på Middle. Her vises hun ikke, og heller ikke hvorfor.
    expect(names.some((text) => text.includes('Ida'))).toBe(false)
    expect(screen.queryByRole('list', { name: 'Asked for another spot' })).toBeNull()
    expect(screen.queryByText('One spot per comedian.')).toBeNull()

    // Én får tilbud nå, og høyst fem reserver står under i én liste
    // (Tom, ClickUp «Line Up fane»). Ingen «Show the rest».
    expect(within(list).getByText('These comedians get an offer. The first to accept is booked.')).toBeTruthy()
    expect(within(list).getByText('If none of the above accept by tomorrow, these are asked next.')).toBeTruthy()
    expect(names.find((text) => /Bo|Cy|Dan/.test(text))).toContain('Bo')
    expect(within(list).getByText('Gus')).toBeTruthy()
    expect(within(list).queryByRole('button', { name: /Show the rest/ })).toBeNull()
    expect(within(list).queryByText(/Only \d+ more/)).toBeNull()

    // To knapper, tydelig skilt: ut av plassen, og ut av hele showet.
    expect(within(list).getByRole('button', { name: 'Remove Cy from this spot' })).toBeTruthy()
    expect(within(list).getByRole('button', { name: 'Remove Cy from the show' })).toBeTruthy()

    // Den øverste i køen er den sidepanelet sier blir spurt først.
    const side = within(screen.getByRole('navigation', { name: 'Lineup spots' })).getAllByRole('button')
    expect(side[0].textContent).toContain('Bo first')
    expect(screen.getByRole('button', { name: 'Move Bo up' })).toHaveProperty('disabled', true)
    expect(screen.getByText(/to two different comedians · 2 spots/)).toBeTruthy()

    // Hvordan køen virker, står bak Help.
    fireEvent.click(screen.getByRole('button', { name: 'Help' }))
    expect(await screen.findByText('Who gets asked first')).toBeTruthy()
    // Forskjellen på de to fjern-knappene står i Help.
    expect(screen.getByText('Remove from this spot')).toBeTruthy()
    expect(screen.getByText('Remove from the show')).toBeTruthy()
  })

  it('leaves out the next-in-line text when no one is left after those asked now', async () => {
    render(<LineupQueueDialog showId="show-1" open onOpenChange={() => {}} mode="start" />)
    fireEvent.click(await screen.findByRole('button', { name: /Middle/ }))
    const list = await screen.findByRole('list', { name: 'Queue for Middle' })
    expect(within(list).getByText('Ida')).toBeTruthy()
    expect(within(list).queryByText(/If none of the above accept/)).toBeNull()
  })

  it('promises nothing on a paused spot or when no more rounds go out', async () => {
    const original = queue.value as Extract<LineupQueue, { ok: true }>
    queue.value = {
      ...original,
      spots: [
        spot({ requirementId: 'paused', position: 1, roleName: 'Paused', note: 'paused', nowCount: 0, tomorrowCount: 0, queue: hostQueue.slice(1) }),
        spot({ requirementId: 'capped', position: 2, roleName: 'Capped', nowCount: 1, tomorrowCount: 0, queue: hostQueue.slice(1) }),
      ],
    } satisfies LineupQueue
    try {
      render(<LineupQueueDialog showId="show-1" open onOpenChange={() => {}} mode="review" />)
      fireEvent.click(await screen.findByRole('button', { name: /Paused/ }))
      const paused = await screen.findByRole('list', { name: 'Queue for Paused' })
      expect(within(paused).queryByText(/get an offer/)).toBeNull()
      // Bo får tilbudet på Capped, så han står ikke her.
      expect(within(paused).queryByText('Bo')).toBeNull()
      expect(within(paused).getAllByRole('button', { name: /from the show$/ }).length).toBeGreaterThan(0)

      fireEvent.click(screen.getByRole('button', { name: /Capped/ }))
      const capped = await screen.findByRole('list', { name: 'Queue for Capped' })
      expect(within(capped).getByText(/^These comedians get an offer/)).toBeTruthy()
      expect(within(capped).queryByText(/by tomorrow/)).toBeNull()
    } finally {
      queue.value = original
    }
  })
})

describe('remove from show', () => {
  it('takes the comedian off every spot and offers an undo', async () => {
    render(<LineupQueueDialog showId="show-1" open onOpenChange={() => {}} mode="start" />)
    const list = await screen.findByRole('list', { name: 'Queue for Host' })
    const button = within(list).getByRole('button', { name: 'Remove Cy from the show' })
    // Knappene er låst til køen er ferdig lastet.
    await waitFor(() => expect(button).toHaveProperty('disabled', false))
    fireEvent.click(button)
    expect(await screen.findByText(/Removed from this show: Cy/)).toBeTruthy()
    await waitFor(() => {
      const names = within(screen.getByRole('list', { name: 'Queue for Host' })).getAllByRole('listitem').map((item) => item.textContent ?? '')
      expect(names.some((text) => text.includes('Cy'))).toBe(false)
    })
  })
})
