'use client'

import { useMemo, useState } from 'react'
import { ArrowLeft, Search } from 'lucide-react'
import { artistMatchesRole } from '@/lib/artist-roles'

/** Score ligger bevisst ikke her: bookeren skal ikke se den. */
export type LineupArtist = {
  id: string
  full_name: string
  stage_name: string | null
  category: string[] | null
}

function artistLabel(artist: LineupArtist) {
  return artist.stage_name ?? artist.full_name
}

/** Søk og velg en komiker til en plass. Brukes også av «Choose comedian» på Line up. */
export function ArtistPicker({
  title,
  roleName,
  artists,
  onBack,
  onPick,
}: {
  title: string
  roleName: string
  artists: LineupArtist[]
  /** Uten = ingen tilbakeknapp (velgeren står for seg selv). */
  onBack?: () => void
  onPick: (artist: LineupArtist) => void
}) {
  const [query, setQuery] = useState('')

  // Comedians who actually do this kind of spot come first — the rest stay
  // reachable, because a booker sometimes knows better than the category.
  const ordered = useMemo(() => {
    const text = query.trim().toLowerCase()
    return artists
      .filter((artist) => !text || artistLabel(artist).toLowerCase().includes(text))
      .sort((a, b) => {
        const matchDelta = Number(artistMatchesRole(roleName, b)) - Number(artistMatchesRole(roleName, a))
        if (matchDelta !== 0) return matchDelta
        return artistLabel(a).localeCompare(artistLabel(b))
      })
  }, [artists, query, roleName])

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-1.5 px-1 pb-1.5">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="rounded-lg p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label="Back"
          >
            <ArrowLeft className="size-3.5" />
          </button>
        )}
        <span className="text-xs font-semibold">{title}</span>
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search artists"
          className="w-full rounded-xl border bg-background py-2 pl-8 pr-3 text-sm outline-none focus:ring-2 focus:ring-ring"
        />
      </div>

      <div className="mt-1.5 max-h-64 overflow-y-auto">
        {ordered.length === 0 ? (
          <p className="px-3 py-4 text-center text-xs text-muted-foreground">No artists available.</p>
        ) : (
          ordered.map((artist) => (
            <button
              key={artist.id}
              type="button"
              onClick={() => onPick(artist)}
              className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left transition-colors hover:bg-accent hover:text-accent-foreground"
            >
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{artistLabel(artist)}</span>
            </button>
          ))
        )}
      </div>
    </div>
  )
}
