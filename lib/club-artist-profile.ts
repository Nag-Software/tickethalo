import { createAdminClient } from '@/lib/supabase/admin'
import { NEUTRAL_SCORE, isSkillLevel } from '@/lib/artist-score'
import type { Artist, ClubArtist, ClubBookingType, EnergyLevel, SkillLevel } from '@/types/database'

type Db = ReturnType<typeof createAdminClient>

/**
 * Klubbens vurdering av en komiker.
 *
 * Roller, energi, notater, flagg og score er klubbens mening og ligger på
 * `club_artists` (migrasjon 043 og 061). De samme kolonnene står fortsatt på
 * `artists`, men de er komikerens egen beskrivelse — leser man dem for å
 * avgjøre hva klubben mener, er man tilbake til én delt sannhet for alle.
 *
 * Derfor går alle klubbflater gjennom denne modulen.
 */

const REVIEW_FIELDS = 'artist_id, category, admin_energy_level, admin_notes, is_flagged, flag_reason, flagged_at, score, skill_level_override, booking_type'

export type ClubArtistReview = Pick<
  ClubArtist,
  'category' | 'admin_energy_level' | 'admin_notes' | 'is_flagged' | 'flag_reason' | 'flagged_at' | 'score' | 'skill_level_override' | 'booking_type'
>

/** Det en komiker har før klubben har vurdert hen. */
export const EMPTY_REVIEW: ClubArtistReview = {
  category: null,
  admin_energy_level: null,
  admin_notes: null,
  is_flagged: false,
  flag_reason: null,
  flagged_at: null,
  score: NEUTRAL_SCORE,
  skill_level_override: null,
  booking_type: 'regular',
}

/** Klubbens vurdering av én komiker. Null = ikke knyttet til klubben. */
export async function clubArtistReview(
  db: Db,
  clubId: string | null,
  artistId: string,
): Promise<ClubArtistReview | null> {
  if (!clubId || !artistId) return null

  const { data, error } = await db
    .from('club_artists')
    .select(REVIEW_FIELDS)
    .eq('club_id', clubId)
    .eq('artist_id', artistId)
    .maybeSingle()

  if (error) throw new Error(error.message)
  return data ? toReview(data) : null
}

/**
 * Vurderingene for hele klubbens liste, slått opp på artist-id.
 *
 * Ett oppslag for alle: sidene her viser opptil et par hundre komikere, og
 * én spørring per rad ville blitt like mange rundturer.
 */
export async function clubArtistReviews(
  db: Db,
  clubId: string | null,
): Promise<Map<string, ClubArtistReview>> {
  if (!clubId) return new Map()

  const { data, error } = await db
    .from('club_artists')
    .select(REVIEW_FIELDS)
    .eq('club_id', clubId)

  if (error) throw new Error(error.message)
  return new Map((data ?? []).map((row) => [row.artist_id as string, toReview(row)]))
}

/**
 * Vurderingene for flere klubber i én spørring, gruppert per klubb.
 *
 * Showoversikten regner varsler for hver klubb brukeren har tilgang til, og
 * superadmin har tilgang til alle. Ett oppslag per klubb der ble en runde
 * til databasen per klubb på plattformen, hver gang siden ble åpnet.
 */
export async function clubArtistReviewsByClub(
  db: Db,
  clubIds: string[],
): Promise<Map<string, Map<string, ClubArtistReview>>> {
  const byClub = new Map<string, Map<string, ClubArtistReview>>()
  for (const clubId of clubIds) byClub.set(clubId, new Map())
  if (clubIds.length === 0) return byClub

  const { data, error } = await db
    .from('club_artists')
    .select(`club_id, ${REVIEW_FIELDS}`)
    .in('club_id', clubIds)

  if (error) throw new Error(error.message)

  for (const row of data ?? []) {
    const clubId = row.club_id as string
    const reviews = byClub.get(clubId)
    if (!reviews) continue
    reviews.set(row.artist_id as string, toReview(row))
  }

  return byClub
}

const ROSTER_ARTIST_FIELDS = 'id, full_name, stage_name, email, profile_image_url, status, created_at'

export type ClubRosterArtist = Pick<
  Artist,
  'id' | 'full_name' | 'stage_name' | 'email' | 'profile_image_url' | 'status' | 'created_at'
>

export type ClubRosterEntry = { artist: ClubRosterArtist; review: ClubArtistReview }

/**
 * Klubbens komikerliste: komikeren og klubbens vurdering av hen, nyeste først.
 *
 * Én spørring. Lista var før to rundturer etter hverandre — vurderingene for å
 * finne hvem som er med, så komikerne med alle ID-ene i en `in()`. Databasen
 * svarer på under et millisekund; det er rundturene fra serveren som koster,
 * så komikeren bakes inn i koblingen og søket gjøres i samme runde.
 */
export async function clubArtistRoster(
  db: Db,
  clubId: string | null,
  { search = '', limit = 200 }: { search?: string; limit?: number } = {},
): Promise<ClubRosterEntry[]> {
  if (!clubId) return []

  // `!inner` gjør søket på komikeren til et filter på koblingen — ellers ble
  // koblinger uten treff stående med `artists: null`. Å sortere på en innbakt
  // kolonne krever at kolonnen også er valgt, derfor `created_at` over.
  let query = db
    .from('club_artists')
    .select(`${REVIEW_FIELDS}, artists!inner(${ROSTER_ARTIST_FIELDS})`)
    .eq('club_id', clubId)
    .order('artists(created_at)', { ascending: false })
    .limit(limit)

  // `%` er jokertegn i `ilike`. Resten av søket står i anførselstegn, så komma
  // og parenteser er tekst å lete etter og ikke en del av filtersyntaksen.
  const term = search.replace(/%/g, ' ').trim()
  if (term) {
    const pattern = `"%${term.replace(/[\\"]/g, (char) => `\\${char}`)}%"`
    query = query.or(
      `full_name.ilike.${pattern},stage_name.ilike.${pattern},email.ilike.${pattern}`,
      { referencedTable: 'artists' },
    )
  }

  const { data, error } = await query
  if (error) throw new Error(error.message)

  // `Relationships` i den genererte Database-typen er tom, så formen på det
  // innbakte treet settes for hånd — samme grep som i `lib/session`.
  const rows = (data ?? []) as unknown as Array<Record<string, unknown> & { artists: ClubRosterArtist }>
  return rows.map((row) => ({ artist: row.artists, review: toReview(row) }))
}

/**
 * Skriver klubbens vurdering. Bare feltene som faktisk sendes inn.
 *
 * Scoren er ikke med: den er avledet av vurderingene etter showene og settes
 * bare av `recalculateClubArtistScore`.
 */
export async function saveClubArtistReview(
  db: Db,
  clubId: string,
  artistId: string,
  patch: Partial<Omit<ClubArtistReview, 'score'>>,
) {
  if (Object.keys(patch).length === 0) return

  // `select()` for å se hva som faktisk ble truffet. Uten den ville en
  // lagring på en komiker klubben ikke har knyttet til seg treffe null rader
  // og melde suksess — skjemaet ser ut til å virke, men ingenting skjer.
  const { data, error } = await db
    .from('club_artists')
    .update(patch)
    .eq('club_id', clubId)
    .eq('artist_id', artistId)
    .select('artist_id')

  if (error) throw new Error(error.message)
  if (!data || data.length === 0) {
    throw new Error('This comedian is not connected to your club, so there is nothing to save.')
  }
}

function toReview(row: Record<string, unknown>): ClubArtistReview {
  return {
    category: (row.category as string[] | null) ?? null,
    admin_energy_level: (row.admin_energy_level as EnergyLevel | null) ?? null,
    admin_notes: (row.admin_notes as string | null) ?? null,
    is_flagged: Boolean(row.is_flagged),
    flag_reason: (row.flag_reason as string | null) ?? null,
    flagged_at: (row.flagged_at as string | null) ?? null,
    // numeric kommer som tekst fra PostgREST.
    score: row.score != null ? Number(row.score) : NEUTRAL_SCORE,
    skill_level_override: isSkillLevel(row.skill_level_override) ? row.skill_level_override : null,
    booking_type: isClubBookingType(row.booking_type) ? row.booking_type : 'regular',
  }
}

export function isClubBookingType(value: unknown): value is ClubBookingType {
  return value === 'regular' || value === 'guest'
}

/**
 * Kan auto-bookeren foreslå komikeren på dette showet? En gjest bare når hen
 * har søkt på det — ellers står hen på lista for å bookes for hånd.
 */
export function autoBookable(review: Pick<ClubArtistReview, 'booking_type'>, applied: boolean): boolean {
  return review.booking_type !== 'guest' || applied
}

/**
 * Legger klubbens vurdering over komikerradene motoren matcher på.
 *
 * Rollene og energien som avgjør om noen passer et show-krav skal være
 * klubbens, ikke komikerens egen beskrivelse — og scoren som avgjør
 * rekkefølgen i køen, skal være den klubben selv har gitt. Komikere klubben har flagget
 * faller ut her — flagget gjelder bare denne klubben, så det kan ikke
 * filtreres i spørringen mot `artists`.
 */
export function withClubReview<T extends { id: string }>(
  artists: T[],
  reviews: Map<string, ClubArtistReview>,
): Array<T & { category: string[] | null; admin_energy_level: EnergyLevel | null; score: number; skill_level_override: SkillLevel | null }> {
  return artists.flatMap((artist) => {
    const review = reviews.get(artist.id)
    if (!review || review.is_flagged) return []
    return [{
      ...artist,
      category: review.category,
      admin_energy_level: review.admin_energy_level,
      score: review.score,
      skill_level_override: review.skill_level_override,
    }]
  })
}
