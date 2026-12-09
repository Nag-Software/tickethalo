import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('next/image', () => ({
  // `fill` er en Next-prop, ikke et img-attributt. En vanlig <img> holder i jsdom.
  // eslint-disable-next-line @next/next/no-img-element
  default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}))

import { PosterArchive, type ArchivedPoster } from '@/app/admin-app/(protected)/shows/[id]/marketing/poster-archive'

function posters(count: number): ArchivedPoster[] {
  // Nyeste først, slik fanen henter dem.
  return Array.from({ length: count }, (_, index) => ({
    id: `poster-${index + 1}`,
    fileUrl: `https://example.test/poster-${index + 1}.png`,
    source: 'ai',
    createdAt: new Date(Date.UTC(2026, 11, 20 - index, 12)).toISOString(),
    isActive: index === 0,
    isOutdated: false,
  }))
}

function renderArchive(count: number) {
  render(
    <PosterArchive
      showId="show-1"
      posters={posters(count)}
      restoreAction={vi.fn().mockResolvedValue({ posterUrl: '' })}
      deleteAction={vi.fn().mockResolvedValue(undefined)}
    />
  )
}

describe('poster archive', () => {
  it('shows the four latest posters, and the rest behind one button', () => {
    renderArchive(7)

    expect(screen.getAllByRole('listitem')).toHaveLength(4)
    expect(screen.getByRole('img', { name: /20 Dec/ })).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: /16 Dec/ })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Show all previous posters (7)' }))

    expect(screen.getAllByRole('listitem')).toHaveLength(7)
    expect(screen.queryByRole('button', { name: /Show all previous posters/ })).not.toBeInTheDocument()
  })

  it('has no show-all button when four or fewer posters exist', () => {
    renderArchive(4)
    expect(screen.getAllByRole('listitem')).toHaveLength(4)
    expect(screen.queryByRole('button', { name: /Show all previous posters/ })).not.toBeInTheDocument()
  })

  it('offers delete on every poster except the one in use', () => {
    renderArchive(3)
    expect(screen.getAllByRole('button', { name: 'Delete this poster permanently' })).toHaveLength(2)
  })
})
