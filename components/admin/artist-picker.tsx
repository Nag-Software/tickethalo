'use client'

import { useId, useMemo, useState } from 'react'
import { Check, Search } from 'lucide-react'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { FIELD_FRAME_CLASS } from './form-fields'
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

export function ArtistPicker({
  roleName, artists, selectedId, onPick, disabled,
}: {
  roleName: string
  artists: LineupArtist[]
  selectedId?: string
  onPick: (artist: LineupArtist | null) => void
  disabled: boolean
}) {
  const searchId = useId()
  const [query, setQuery] = useState('')

  // Comedians who actually do this kind of spot come first — the rest stay
  // reachable, because a booker sometimes knows better than the category.
  const ordered = useMemo(() => {
    const text = query.trim().toLowerCase()
    return artists
      .filter((artist) => !text || artistLabel(artist).toLowerCase().includes(text) || artist.full_name.toLowerCase().includes(text))
      .sort((a, b) => {
        const matchDelta = Number(artistMatchesRole(roleName, b)) - Number(artistMatchesRole(roleName, a))
        if (matchDelta !== 0) return matchDelta
        return artistLabel(a).localeCompare(artistLabel(b))
      })
  }, [artists, query, roleName])

  return (
    <div className="flex min-h-0 flex-col gap-2">
      <Field className="shrink-0 gap-1.5">
        <FieldLabel htmlFor={searchId}>Search</FieldLabel>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            id={searchId}
            placeholder="Name or stage name"
            className={`${FIELD_FRAME_CLASS} pl-9 focus-visible:ring-2 focus-visible:ring-ring/25`}
            value={query}
            disabled={disabled}
            onChange={(event) => {
              setQuery(event.target.value)
              onPick(null)
            }}
          />
        </div>
      </Field>
      <div className="max-h-80 overflow-y-auto overscroll-contain p-1">
        {ordered.length === 0 ? (
          <p role="status" className="py-6 text-center text-sm text-muted-foreground">
            {artists.length ? 'No matches. Try another name.' : 'No comedians available.'}
          </p>
        ) : ordered.map(artist => {
          const name = artistLabel(artist)
          return (
            <Button key={artist.id} type="button" variant="ghost" disabled={disabled}
              aria-pressed={selectedId === artist.id} onClick={() => onPick(artist)}
              className="h-auto w-full justify-start gap-3 rounded-lg px-3 py-2 text-left aria-pressed:bg-accent">
              <Avatar><AvatarFallback>{name.slice(0, 1).toUpperCase()}</AvatarFallback></Avatar>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{name}</span>
                {name !== artist.full_name && (
                  <span className="block truncate text-xs font-normal text-muted-foreground">{artist.full_name}</span>
                )}
              </span>
              {selectedId === artist.id && <Check />}
            </Button>
          )
        })}
      </div>
    </div>
  )
}
