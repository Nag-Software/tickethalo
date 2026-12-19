import { showSlugBase } from '@/lib/show-series'

import { createAdminClient } from '@/lib/supabase/admin'
import { DEFAULT_TICKET_TYPE_NAME } from '@/lib/ticket-types'

/**
 * 6.4 Create show (draft)
 */
export async function createShow(input: {
  title: string
  dates: string[]
  description?: string
  start_time?: string
  end_time?: string
  /** Stedet slik `resolveShowVenue` avgjorde det — se lib/show-venue-write.ts. */
  venue_name?: string | null
  venue_address?: string | null
  club_location_id?: string | null
  capacity?: number
  /** Prisen på showets første billettype, «Standard». */
  ticket_price?: number
  currency?: string
  club_id: string
}) {
  const admin = createAdminClient()

  const { data: club, error: cityError } = await admin.from('clubs').select('city').eq('id', input.club_id).single()
  if (cityError) throw new Error(cityError.message)
  const title = input.title.trim()
  if (!title) throw new Error('Give the show a title.')
  const base = showSlugBase(title, club.city)
  const shows = input.dates.map(date => ({
    id: crypto.randomUUID(), title, date,
    description: input.description ?? null,
    start_time: input.start_time ?? null,
    end_time: input.end_time ?? null,
    venue_name: input.venue_name ?? null,
    venue_address: input.venue_address ?? null,
    club_location_id: input.club_location_id ?? null,
    capacity: input.capacity ?? null,
    currency: input.currency ?? 'NOK',
    club_id: input.club_id,
    status: 'draft' as const,
    recurring: input.dates.length > 1,
  }))
  // One insert for the whole series. The unique index arbitrates simultaneous creates.
  for (let attempt = 0; ; attempt++) {
    const { data, error: lookupError } = await admin.from('shows').select('slug').like('slug', base + '-%')
    if (lookupError) throw new Error(lookupError.message)
    const taken = new Set(data.map(row => row.slug))
    let next = 1
    const rows = shows.map(show => {
      while (taken.has(base + '-' + next)) next++
      return { ...show, slug: base + '-' + next++ }
    })
    const { error } = await admin.from('shows').insert(rows)
    if (!error) break
    if (error.code !== '23505' || attempt >= 4) throw new Error(error.message)
  }

  // Prisen er showets første billettype. `shows.ticket_price` følger av den
  // (triggeren i migrasjon 073).
  if (input.ticket_price !== undefined) {
    const { error: typeError } = await admin
      .from('show_ticket_types')
      .insert(shows.map(show => ({ show_id: show.id, name: DEFAULT_TICKET_TYPE_NAME, price: input.ticket_price!, position: 0 })))
    if (typeError) throw new Error(`The event was created, but its ticket price could not be saved: ${typeError.message}`)
  }

  return shows
}


/*
 * `updateShowStatus` er fjernet.
 *
 * Den satte hvilken som helst status på et show, og var dermed en vei til
 * `published` utenom `automateFullbookedShow` — altså utenom kravet om full
 * lineup og ferdig Connect-oppsett. Ingenting i grensesnittet brukte den.
 * Vakten i migrasjon 053 stopper den veien i databasen, men funksjonen selv
 * hadde ingen jobb igjen.
 */
