import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

/**
 * Søknadene er åpne eller stengte for hele showet (ClickUp, Tom 2026-12-01).
 * Bryteren skal slå om med en gang (ClickUp 1an2gnpzuhd), og publikum og
 * frist vises bare når søknadene er åpne.
 */

const action = vi.hoisted(() => ({ resolve: null as null | (() => void) }))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/actions/submissions', () => ({
  setSubmissionsAudienceAction: vi.fn(),
  setSubmissionsDeadlineAction: vi.fn(),
  setShowApplicationsOpenAction: vi.fn(() => new Promise<void>((resolve) => { action.resolve = resolve })),
}))

const { ApplicationsCard } = await import('@/app/admin-app/(protected)/shows/[id]/lineup-ui')
const { setShowApplicationsOpenAction } = await import('@/lib/actions/submissions')

const props = { showId: 'show-1', audience: 'roster' as const, closeAt: null, rosterSize: 4, disabled: false }

describe('applications switch', () => {
  it('opens the whole show at once, before the server answers', async () => {
    render(<ApplicationsCard {...props} open={false} hasSpots />)

    const toggle = screen.getByRole('switch', { name: 'Applications' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(screen.queryByText('Our comedians')).toBeNull()

    fireEvent.click(toggle)

    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(toggle.textContent).toContain('On')
    const sent = vi.mocked(setShowApplicationsOpenAction).mock.calls[0][0] as FormData
    expect(sent.get('show_id')).toBe('show-1')
    expect(sent.get('open')).toBe('true')
    expect(sent.has('req_id')).toBe(false)

    await act(async () => { action.resolve?.() })
  })

  it('shows who can apply and the deadline while open', () => {
    render(<ApplicationsCard {...props} open hasSpots />)
    expect(screen.getByText('Our comedians')).toBeTruthy()
    expect(screen.getByLabelText('Application deadline')).toBeTruthy()
  })

  it('cannot be switched on before the show has spots', () => {
    render(<ApplicationsCard {...props} open={false} hasSpots={false} />)
    expect((screen.getByRole('switch', { name: 'Applications' }) as HTMLButtonElement).disabled).toBe(true)
  })
})
