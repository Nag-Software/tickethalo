import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SubmissionsTab } from '@/app/admin-app/(protected)/shows/[id]/submissions-tab'
import type { SubmissionItem, SubmissionsView } from '@/app/admin-app/(protected)/shows/[id]/submissions-data'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/lib/actions/submissions', () => ({
  approveSubmissionAction: vi.fn(),
  declineSubmissionAction: vi.fn(),
  reopenSubmissionAction: vi.fn(),
}))

function item(id: string, name: string, group: SubmissionItem['group']): SubmissionItem {
  return {
    id,
    status: 'pending',
    source: 'open_call',
    message: null,
    appliedLabel: '2 days ago',
    respondedLabel: null,
    artist: { id: `artist-${id}`, name, legalName: null, imageUrl: null, details: [] },
    onRoster: group !== 'new',
    group,
    offerStatus: null,
    waitlist: false,
    blocker: null,
    spotLabel: null,
  }
}

const view: SubmissionsView = {
  isFull: false,
  spots: [{ requirementId: 'r1', position: 1, roleName: 'Middle', feeLabel: '1 000 kr', open: true, quantity: 2, filled: 0 }],
  items: [item('1', 'Nora New', 'new'), item('2', 'Gina Guest', 'guest'), item('3', 'Rolf Regular', 'regular')],
}

describe('applications tab', () => {
  it('groups applicants into regular comedians, guests and need approval', () => {
    render(<SubmissionsTab showId="5f0c6c2e-1d2b-4c1e-9a43-2d4f1b7d9e10" view={view} />)
    const section = screen.getByRole('region', { name: 'Applications' })
    const text = section.textContent ?? ''

    expect(text).toMatch(/Regular comedians · 1[\s\S]*Rolf Regular[\s\S]*Guests · 1[\s\S]*Gina Guest[\s\S]*Need approval · 1[\s\S]*Nora New/)
    expect(within(section).getAllByRole('list')).toHaveLength(3)
  })
})
