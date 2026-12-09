import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_BOOKING_SETTINGS } from '@/lib/booking-settings'
import type { PoolComedian } from '@/lib/booking-pool'

const loadSimulationAction = vi.fn()
const saveBookingSettingsAction = vi.fn()

vi.mock('@/app/superadmin/(protected)/booking/simulation-actions', () => ({
  loadSimulationAction: (...args: unknown[]) => loadSimulationAction(...args),
}))
vi.mock('@/app/superadmin/(protected)/booking/actions', () => ({
  saveBookingSettingsAction: (...args: unknown[]) => saveBookingSettingsAction(...args),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const { EngineLab } = await import('@/app/superadmin/(protected)/booking/engine-lab')

function comedian(id: string, name: string, overrides: Partial<PoolComedian> = {}): PoolComedian {
  return {
    id, email: `${id}@example.com`, full_name: name, stage_name: null, profile_image_url: null, gender: null,
    category: ['stand-up'], admin_energy_level: null, score: 5, skill_override: null, booking_type: 'regular',
    approved: true, flagged: false, onRoster: true, applied: false, unavailable: false, sameDayBookings: [], clubBookings: [],
    ...overrides,
  }
}

const pool = [
  comedian('a', 'Ada Strong', { skill_override: 6 }),
  comedian('b', 'Bo Busy', { score: 8.3, clubBookings: [{ show_id: 'x', date: '2027-03-05' }] }),
  comedian('c', 'Cy New'),
  comedian('g', 'Gus Guest', { booking_type: 'guest', score: 9 }),
]

const clubs = [{ id: '00000000-0000-4000-8000-000000000001', name: 'Latter', city: 'Oslo' }]

function rankedNames() {
  return within(screen.getByRole('list', { name: 'Queue' })).getAllByRole('listitem').map((li) => li.textContent ?? '')
}

beforeEach(() => {
  loadSimulationAction.mockResolvedValue({
    data: { show: { id: '', date: '2027-03-12', start_time: '20:00' }, spots: [], pool },
  })
  saveBookingSettingsAction.mockResolvedValue({ status: 'saved', message: 'Settings saved.', issues: {}, savedAt: 1 })
})

describe('the engine lab', () => {
  it('loads the real comedians and ranks them by skill level', async () => {
    render(<EngineLab saved={DEFAULT_BOOKING_SETTINGS} clubs={clubs} shows={[]} />)
    fireEvent.click(screen.getByRole('button', { name: /Load comedians/ }))
    await waitFor(() => expect(screen.getByRole('list', { name: 'Queue' })).toBeTruthy())

    const names = rankedNames()
    expect(names).toHaveLength(3)
    expect(names[0]).toContain('Ada Strong')
    expect(names[1]).toContain('Bo Busy')
    expect(names[2]).toContain('Cy New')
  })

  it('lets a fixed rule be switched off in the simulation only', async () => {
    render(<EngineLab saved={DEFAULT_BOOKING_SETTINGS} clubs={clubs} shows={[]} />)
    fireEvent.click(screen.getByRole('button', { name: /Load comedians/ }))
    await waitFor(() => screen.getByRole('list', { name: 'Queue' }))

    fireEvent.click(screen.getByRole('switch', { name: 'Guests only when they applied' }))
    // Gjesten er med nå, rett under Ada (nivå 6 = 9.5 slår scoren 9.0).
    expect(rankedNames()).toHaveLength(4)
    expect(rankedNames()[1]).toContain('Gus Guest')
    expect(screen.getByText(/only apply in the simulation/)).toBeTruthy()
    // Å slå av en regel er ikke noe som lagres.
    expect((screen.getByRole('button', { name: /Save to production/ }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('saves a priority switched off as 0 points', async () => {
    render(<EngineLab saved={DEFAULT_BOOKING_SETTINGS} clubs={clubs} shows={[]} />)
    fireEvent.click(screen.getByRole('switch', { name: 'Rotation' }))
    fireEvent.click(screen.getByRole('button', { name: /Save to production/ }))

    await waitFor(() => expect(saveBookingSettingsAction).toHaveBeenCalled())
    const formData = saveBookingSettingsAction.mock.calls.at(-1)?.[1] as FormData
    expect(formData.get('rotation_penalty')).toBe('0')
    expect(formData.get('quality_weight')).toBe(String(DEFAULT_BOOKING_SETTINGS.quality_weight))
  })

  it('shows a season per skill level', async () => {
    render(<EngineLab saved={DEFAULT_BOOKING_SETTINGS} clubs={clubs} shows={[]} />)
    fireEvent.click(screen.getByRole('button', { name: /Load comedians/ }))
    await waitFor(() => screen.getByRole('list', { name: 'Queue' }))

    fireEvent.click(screen.getByRole('tab', { name: 'Season' }))
    expect(screen.getByText('Most for one')).toBeTruthy()
    expect(screen.getByText(/Comedians booked/i)).toBeTruthy()
  })
})
