import { createAdminClient } from '@/lib/supabase/admin'
import { sendBookingOfferEmail, sendSpotAvailableEmail } from '@/lib/email/mailer'
import { requirementFeeLabel } from '@/lib/booking-spots'
import { formatDuration } from '@/lib/spot-duration'
import {
  isEligibleForSpot,
  pendingOffersToWithdraw,
  planOfferWave,
  spotOrder,
  waveEntries,
  type ArtistBooking,
  type SpotQueue,
  type WaveEntry,
} from '@/lib/booking-rules'
import { isRushMode, lineupDeadlineAt, offerExpiresAt, offerTarget } from '@/lib/booking-schedule'
import { lineupDeadlineDaysFor, type BookingSettings } from '@/lib/booking-settings'
import { loadBookingSettings } from '@/lib/booking-settings-store'
import { DEFAULT_SKILL_LEVEL, effectiveSkillLevel, type SkillLevel } from '@/lib/artist-score'
import type { ArtistGender, EnergyLevel, RequirementCompensationType } from '@/types/database'
import { EMPTY_REVIEW, clubArtistReviews, type ClubArtistReview } from '@/lib/club-artist-profile'
import { atOpenOfferCap, canHoldOffer, poolExclusion, toCandidate, type PoolComedian } from '@/lib/booking-pool'
import { normalizeArtistRoleList } from '@/lib/artist-roles'
import { appUrl } from '@/lib/app-url'
import { showVenue } from '@/lib/show-venue'
import { gigTypesText } from '@/lib/gig-types'
import { unpaidNoteForRole, type ClubSpotType } from '@/lib/spot-types'
import { getClubSpotTypes } from '@/lib/spot-types-data'
import { markApplicationOffered } from '@/lib/applicant-offers'

/**
 * Bookingmotoren: hvem som får tilbud på et show, og utsendingen av dem.
 *
 * Bor utenfor lib/actions/booking.ts med vilje. Alt som eksporteres fra en
 * `'use server'`-fil kan kalles fra nettleseren, og forslaget før Start
 * booking og de godkjente valgene skal bare nås gjennom handlinger som
 * sjekker at brukeren har tilgang til showet — se `suggestLineupAction` og
 * `startBookingAction` i app/admin-app/(protected)/shows/actions.ts.
 *
 * Reglene står i lib/booking-rules.ts og lib/booking-schedule.ts; her hentes
 * radene og skrives tilbudene.
 */

type Db = ReturnType<typeof createAdminClient>

/**
 * Showene motoren jobber på.
 *
 * `published` er med med vilje: faller en komiker fra etter at billettene er
 * lagt ut, blir showet stående publisert, og plassen skal fylles igjen. Et
 * `fullbooked` show har ingen ledige seter, så kvoten gir det ingenting —
 * men blir en plass ledig igjen, skal motoren ta den.
 */
export const ENGINE_STATUSES = ['booking', 'fullbooked', 'published'] as const

/**
 * Honoraret, rollen og stedet slik komikeren skal lese tilbudet.
 *
 * Et fast honorar kopieres til `booking_offers.fee_amount` når tilbudet
 * opprettes — uten det står tilbudssiden igjen med «ikke satt» selv om
 * bookeren har satt honoraret på lineup-plassen. Prosentavtaler har ikke
 * noe beløp, og leses fra lineup-plassen både i mailen og på siden.
 */
type OfferShow = {
  start_time: string | null
  venue_name: string | null
  venue_address: string | null
  currency: string | null
  /** Valgfri, så en spørring som ikke henter den fortsatt typesjekker — da står ikke linja. */
  gig_types?: string[] | null
}

type OfferRequirement = {
  role_name: string
  duration_minutes?: number | null
  compensation_type: RequirementCompensationType | null
  compensation_amount: number | null
  compensation_percent: number | null
}

export function offerDetails(
  show: OfferShow,
  requirement: OfferRequirement,
  /** Klubbens spot-typer. Uten dem gjelder standarden: Open Spot er ubetalt. */
  spotTypes: readonly ClubSpotType[] | null = null,
) {
  const currency = show.currency || 'NOK'
  return {
    currency,
    feeAmount: requirement.compensation_type === 'fixed' ? requirement.compensation_amount : null,
    fee_label: requirementFeeLabel(requirement, currency),
    role_name: requirement.role_name,
    duration_label: formatDuration(requirement.duration_minutes),
    show_time: show.start_time?.slice(0, 5) ?? null,
    venue: showVenue(show).line,
    gig_type_label: gigTypesText(show.gig_types),
    unpaid_note: unpaidNoteForRole(spotTypes, requirement.role_name, requirement),
  }
}

/**
 * Merker tilbud som har gått ut.
 *
 * Utløpet ble før bare vurdert når komikeren selv åpnet lenken, så et tilbud
 * ingen svarte på ble stående `sent` for alltid. Automatikken teller de
 * åpne tilbudene når den avgjør hvor mange nye den kan sende — to ubesvarte
 * e-poster kunne dermed stoppe bookingen av en plass permanent.
 */
export async function expireStaleOffers(showId?: string) {
  const admin = createAdminClient()
  let query = admin
    .from('booking_offers')
    .update({ status: 'expired', responded_at: new Date().toISOString() })
    .eq('status', 'sent')
    .lt('expires_at', new Date().toISOString())

  if (showId) query = query.eq('show_id', showId)

  const { data, error } = await query.select('id')
  if (error) {
    console.error(`[Booking] Could not expire stale offers: ${error.message}`)
    return 0
  }

  return data?.length ?? 0
}

// ─── Kandidatene ─────────────────────────────────────────────────────────

/**
 * Kandidaten motoren regner på.
 *
 * `category` og `admin_energy_level` kommer fra `club_artists` og ikke fra
 * `artists` — det er klubbens vurdering som avgjør om noen passer et krav.
 * Se `withClubReview`.
 */
export type Candidate = {
  id: string
  email: string
  full_name: string
  stage_name: string | null
  profile_image_url: string | null
  admin_energy_level: EnergyLevel | null
  gender: ArtistGender | null
  category: string[] | null
  /** Snittet av klubbens egne vurderinger, 0–10. Se lib/artist-reviews.ts. */
  score: number
  /** Klubbens eget valg av nivå. Null = følg scoren. Se `effectiveSkillLevel`. */
  skill_override: SkillLevel | null
  /** Bekreftede plasser i samme klubb innenfor rotasjonsvinduet. */
  clubBookingsInWindow: number
  lastClubBookingDate: string | null
  /** Komikeren har markert showdatoen som opptatt. */
  unavailable: boolean
  /** Komikeren står allerede på en annen scene den kvelden. */
  conflicted: boolean
  /** Har søkt på showet, og showet foreslår fra søknadene. */
  applied: boolean
}

export type EngineShow = {
  id: string
  date: string
  start_time: string | null
  club_id: string | null
  /** Søkerne er med i forslaget og står først. Se migrasjon 101. */
}

/**
 * Ubesvarte tilbud per komiker på klubbens andre kommende show.
 *
 * Feiler oppslaget, teller motoren ingen — databasen håndhever taket uansett
 * (migrasjon 108), så verste fall er at rotasjonen ser litt mindre.
 */
async function openClubOffersByArtist(admin: Db, show: EngineShow): Promise<Map<string, number>> {
  const counts = new Map<string, number>()
  if (!show.club_id) return counts

  const today = new Date().toISOString().slice(0, 10)
  const { data: shows, error: showError } = await admin
    .from('shows')
    .select('id')
    .eq('club_id', show.club_id)
    .is('deleted_at', null)
    .gte('date', today)
  if (showError) {
    console.error(`[Booking] Could not load the club's shows for open offers: ${showError.message}`)
    return counts
  }

  const showIds = (shows ?? []).map((row) => row.id).filter((id) => id !== show.id)
  if (showIds.length === 0) return counts

  const nowIso = new Date().toISOString()
  const { data: offers, error } = await admin
    .from('booking_offers')
    .select('artist_id, expires_at')
    .eq('status', 'sent')
    .in('show_id', showIds)
  if (error) {
    console.error(`[Booking] Could not load open offers for show ${show.id}: ${error.message}`)
    return counts
  }

  for (const offer of offers ?? []) {
    if (offer.expires_at && offer.expires_at <= nowIso) continue
    counts.set(offer.artist_id, (counts.get(offer.artist_id) ?? 0) + 1)
  }
  return counts
}

/** Søknadene bookeren fortsatt kan ta stilling til — samme som `OPEN_SUBMISSION_STATUSES`. */
const OPEN_APPLICATION_STATUSES = ['pending', 'shortlisted'] as const

function addDays(date: string, days: number): string {
  const base = Date.parse(`${date}T00:00:00Z`)
  if (Number.isNaN(base)) return date
  return new Date(base + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

/** Komikerne med en åpen søknad på showet. */
async function openApplicantIds(admin: ReturnType<typeof createAdminClient>, showId: string): Promise<string[]> {
  const { data, error } = await admin
    .from('show_submissions')
    .select('artist_id')
    .eq('show_id', showId)
    .in('status', [...OPEN_APPLICATION_STATUSES])
  // Uten søknadene blir forslaget som før — ikke feil.
  if (error) {
    console.error(`[Booking] Could not load applicants for show ${showId}: ${error.message}`)
    return []
  }
  return [...new Set((data ?? []).map((row) => row.artist_id as string))]
}

/**
 * Klubbens vurderinger, pluss en for hver søker klubben ikke har vurdert:
 * rollene hen har på profilen sin, ellers som en ny komiker. Klubbens egen
 * vurdering vinner alltid, og en flagget søker forblir flagget.
 */
export function mergeApplicantReviews(
  reviews: ReadonlyMap<string, ClubArtistReview>,
  artists: ReadonlyArray<{ id: string; category?: string[] | string | null }>,
  applicants: ReadonlySet<string>,
): Map<string, ClubArtistReview> {
  const merged = new Map(reviews)
  for (const artist of artists) {
    if (applicants.has(artist.id) && !merged.has(artist.id)) {
      merged.set(artist.id, { ...EMPTY_REVIEW, category: normalizeArtistRoleList(artist.category) })
    }
  }
  return merged
}

/**
 * Alt som finnes om komikerne for akkurat denne kvelden: hele klubbens liste
 * og søkerne på showet, også dem motoren ikke tar med. Se lib/booking-pool.ts.
 *
 * Fire oppslag for hele listen, ikke ett per komiker: klubbene har opptil et
 * par hundre på lista, og motoren kjører etter hvert svar.
 *
 * `lookaroundDays` er hvor langt rundt showdatoen klubbens bookinger hentes.
 * Motoren trenger bare rotasjonsvinduet; simuleringen henter et helt år, så
 * vinduet kan endres der uten en ny runde til databasen.
 *
 * Null betyr at noe ikke kunne leses. Da er svarene feil på den farlige
 * måten: en tapt kollisjonsspørring betyr «ingen er opptatt», og en tapt
 * utilgjengelighetsspørring betyr «alle kan».
 */
export async function loadComedianPool(
  admin: ReturnType<typeof createAdminClient>,
  show: EngineShow,
  settings: BookingSettings,
  { lookaroundDays }: { lookaroundDays?: number } = {},
): Promise<PoolComedian[] | null> {
  const reviews = await clubArtistReviews(admin, show.club_id)

  // Søkerne på showet (alltid først, migrasjon 102). De som ikke
  // står på klubbens liste ennå, er med likevel — de har søkt på nettopp dette
  // showet — og matches på sin egen profil til de får et tilbud.
  // Bare på et show som hører til en klubb: et tilbud til en søker er å ta
  // hen inn på klubbens liste, og uten klubb finnes ingen liste.
  const applicantIds = show.club_id && show.id
    ? await openApplicantIds(admin, show.id)
    : []
  const applied = new Set(applicantIds)

  const ids = [...new Set([...reviews.keys(), ...applicantIds])]
  if (ids.length === 0) return []

  const around = lookaroundDays ?? settings.rotation_window_days
  const windowEnd = addDays(show.date, around)
  // Tie-breaket spør «når spilte hen her sist». Ett år tilbake holder: den
  // som ikke har spilt på et år, stiller likt med den som aldri har gjort
  // det. Uten en nedre grense hentet spørringen hele klubbens historikk,
  // og id-listen den bygde videre på vokste til den sprengte URL-en.
  const historyStart = addDays(show.date, -Math.max(around, 365))

  const [
    { data: artistRows, error: artistError },
    { data: unavailableRows, error: unavailableError },
    { data: sameDayShows, error: sameDayError },
    { data: clubShows, error: clubShowError },
    openOffers,
  ] = await Promise.all([
    admin.from('artists')
      .select('id, email, full_name, stage_name, profile_image_url, gender, category, status')
      .in('id', ids),
    admin.from('artist_unavailable_dates')
      .select('artist_id')
      .eq('unavailable_date', show.date)
      .in('artist_id', ids),
    // Kollisjon: alt som spilles den kvelden, uansett klubb.
    admin.from('shows')
      .select('id, date, start_time')
      .eq('date', show.date)
      .is('deleted_at', null),
    // Rotasjon: klubbens egne show rundt datoen. Dekker både tellingen i
    // vinduet og «når spilte hen her sist».
    show.club_id
      ? admin.from('shows')
        .select('id, date')
        .eq('club_id', show.club_id)
        .is('deleted_at', null)
        .gte('date', historyStart)
        .lte('date', windowEnd)
      : Promise.resolve({ data: [] as Array<{ id: string; date: string }>, error: null }),
    openClubOffersByArtist(admin, show),
  ])

  const loadError = artistError ?? unavailableError ?? sameDayError ?? clubShowError
  if (loadError) {
    console.error(`[Booking] Could not load candidates for show ${show.id}: ${loadError.message}`)
    return null
  }

  // En søker klubben ikke har vurdert: rollene hen har på profilen sin, ellers
  // som en ny komiker. Klubbens egen vurdering vinner alltid når den finnes.
  const withApplicants = mergeApplicantReviews(reviews, artistRows ?? [], applied)
  const artists = (artistRows ?? []).filter((artist) => withApplicants.has(artist.id))
  if (artists.length === 0) return []

  const artistIds = artists.map((artist) => artist.id)
  const sameDayById = new Map((sameDayShows ?? []).map((row) => [row.id, row]))
  const clubShowById = new Map((clubShows ?? []).map((row) => [row.id, row]))
  const lookupShowIds = [...new Set([...sameDayById.keys(), ...clubShowById.keys()])]

  const { data: spots, error: spotError } = lookupShowIds.length > 0
    ? await admin.from('confirmed_spots')
      .select('artist_id, show_id')
      .in('show_id', lookupShowIds)
      .in('artist_id', artistIds)
      .in('status', ['confirmed', 'completed', 'paid'])
    : { data: [] as Array<{ artist_id: string; show_id: string }>, error: null }

  if (spotError) {
    console.error(`[Booking] Could not load bookings for show ${show.id}: ${spotError.message}`)
    return null
  }

  const sameDayByArtist = new Map<string, ArtistBooking[]>()
  const clubByArtist = new Map<string, Array<{ show_id: string; date: string }>>()
  for (const spot of spots ?? []) {
    const sameDay = sameDayById.get(spot.show_id)
    if (sameDay) {
      const list = sameDayByArtist.get(spot.artist_id) ?? []
      list.push({ show_id: sameDay.id, date: sameDay.date, start_time: sameDay.start_time })
      sameDayByArtist.set(spot.artist_id, list)
    }
    const clubShow = clubShowById.get(spot.show_id)
    if (clubShow) {
      const list = clubByArtist.get(spot.artist_id) ?? []
      list.push({ show_id: clubShow.id, date: clubShow.date })
      clubByArtist.set(spot.artist_id, list)
    }
  }

  const unavailableIds = new Set((unavailableRows ?? []).map((row) => row.artist_id))

  return artists.map((artist): PoolComedian => {
    const review = withApplicants.get(artist.id) ?? EMPTY_REVIEW
    return {
      id: artist.id,
      email: artist.email,
      full_name: artist.full_name,
      stage_name: artist.stage_name ?? null,
      profile_image_url: artist.profile_image_url ?? null,
      gender: (artist.gender ?? null) as ArtistGender | null,
      category: review.category,
      admin_energy_level: review.admin_energy_level,
      score: review.score,
      skill_override: review.skill_override ?? null,
      booking_type: review.booking_type,
      approved: artist.status === 'approved',
      onRoster: reviews.has(artist.id),
      applied: applied.has(artist.id),
      unavailable: unavailableIds.has(artist.id),
      sameDayBookings: sameDayByArtist.get(artist.id) ?? [],
      clubBookings: clubByArtist.get(artist.id) ?? [],
      openClubOffers: openOffers.get(artist.id) ?? 0,
    }
  })
}

/**
 * Komikerne motoren regner på, med rotasjon og kollisjon regnet ut.
 *
 * `pool` er dem som kan få nye tilbud (`poolExclusion` — ikke godkjent, søker
 * klubben ikke har godkjent, gjest som ikke har søkt). `holders` er dem som
 * kan beholde et tilbud som alt er ute (`canHoldOffer`), gjester medregnet.
 */
async function loadCandidates(
  admin: ReturnType<typeof createAdminClient>,
  show: EngineShow,
  settings: BookingSettings,
): Promise<{ pool: Candidate[]; holders: Candidate[] }> {
  const comedians = (await loadComedianPool(admin, show, settings)) ?? []
  const toCandidates = (list: PoolComedian[]) => list.map((comedian) => toCandidate(comedian, show, settings))
  return {
    // Den som har nådd taket på åpne tilbud i klubben, får ingen nye nå.
    // Hen kommer tilbake så snart hen svarer på et av dem.
    pool: toCandidates(comedians.filter((comedian) =>
      poolExclusion(comedian) === null && !atOpenOfferCap(comedian, settings),
    )),
    holders: toCandidates(comedians.filter(canHoldOffer)),
  }
}

export type EngineRequirement = {
  id: string
  role_name: string
  quantity: number
  lineup_position: number
  energy_level: string
  required_gender: string
  min_skill: SkillLevel | null
  submissions_open: boolean | null
  auto_started_at: string | null
  rebook_paused_at: string | null
  /** Låst av bookeren. Se migrasjon 108. */
  locked: boolean
  duration_minutes: number | null
  compensation_type: RequirementCompensationType | null
  compensation_amount: number | null
  compensation_percent: number | null
}

/** Hvor lenge motoren venter etter Start booking før tilbudene går ut. */
export const OFFER_HOLD_MINUTES = 10

// ─── Planen ──────────────────────────────────────────────────────────────

/**
 * `run` er motoren: utløpte tilbud merkes i basen før de telles.
 *
 * `preview` er forslaget før Start booking. Det skriver ingenting, og regner
 * showet som om bookingen startet nå: hver plass som ikke er åpen for
 * søknader, står på dag 1 i bølgen, og et tilbud med passert frist teller
 * som utløpt.
 */
type PlanMode = 'run' | 'preview'

/** Hvorfor det ikke blir noen bølge. */
export type PlanSkipReason = 'not_running' | 'no_spots' | 'show_day' | 'no_candidates' | 'load_failed'

type ShowPlan = {
  show: OfferShow & { id: string; title: string; date: string; status: string; club_id: string | null }
  requirements: EngineRequirement[]
  /**
   * Motoren venter med nye tilbud (`shows.offers_hold_until`). Gjelder bare
   * `run`: forslaget viser det som går ut når ventetiden er over.
   */
  held: boolean
  /** Komikerne bookeren har tatt av showet (`show_artist_booking_exclusions`). */
  excludedArtistIds: ReadonlySet<string>
  pool: Candidate[]
  entries: WaveEntry<EngineRequirement>[]
  /** Komikere som allerede har tilbud, plass eller er tatt av showet. */
  involved: ReadonlySet<string>
  /** Ubesvarte tilbud som ikke lenger holder mål, og skal trekkes. */
  invalidPendingOfferIds: string[]
  /** Plasser som nettopp mistet en komiker — de får «Ledig spot»-e-posten. */
  reopenedRequirementIds: ReadonlySet<string | null>
  expiresAt: string
  settings: BookingSettings
  /** Bookerens kø per plass (`show_requirement_queue`). Tom = motoren rangerer selv. */
  queues: ReadonlyMap<string, SpotQueue>
  /** Tilbudene på showet, med statusen slik planen ser den. */
  offers: Array<{ artist_id: string; show_requirement_id: string | null; status: string }>
  /** Ventende tilbud fra motoren per plass. */
  pendingAuto: ReadonlyMap<string, number>
  /** Hvem som står bekreftet på hver plass. */
  bookedByRequirement: ReadonlyMap<string, string[]>
  rush: boolean
  now: Date
  lineupDeadline: Date
}

/**
 * Alt motoren vet om showet akkurat nå, og plassene som skal ha tilbud.
 *
 * Forslaget og den ekte kjøringen går gjennom denne ene funksjonen, så de
 * kan ikke regne ulikt. Bortsett fra `expireStaleOffers` i `run` skriver den
 * ingenting: trekk og utsending gjør kalleren.
 */
async function loadShowPlan(
  admin: Db,
  showId: string,
  mode: PlanMode,
  /** Forhåndsvisning: plassene som regnes som startet i dag. Utkast = alle. */
  previewStartIds?: ReadonlySet<string>,
): Promise<{ ok: true; plan: ShowPlan } | { ok: false; reason: PlanSkipReason }> {
  const { data: show, error: showError } = await admin
    .from('shows')
    // `*`, ikke en navneliste: står `offers_hold_until` i lista før migrasjon
    // 108 er kjørt, feiler hele spørringen med «Show not found».
    .select('*')
    .eq('id', showId)
    .single()

  if (showError || !show) throw new Error('Show not found')
  const running = ENGINE_STATUSES.includes(show.status as (typeof ENGINE_STATUSES)[number])
  if (!running && !(mode === 'preview' && show.status === 'draft')) return { ok: false, reason: 'not_running' }

  const { data: requirementRows, error: reqError } = await admin
    .from('show_requirements')
    .select('*')
    .eq('show_id', showId)
    .order('lineup_position')
    .order('created_at')

  if (reqError) throw new Error(reqError.message)
  if (!requirementRows?.length) return { ok: false, reason: 'no_spots' }

  // Må skje før tilbudene telles: et utløpt tilbud som fortsatt står `sent`
  // spiser en plass i kvoten under, og da sendes det aldri et nytt.
  if (mode === 'run') await expireStaleOffers(showId)

  const settings = await loadBookingSettings(admin)
  const now = new Date()

  // Plassene åpne for søknader fylles som de andre, med søkerne først
  // (migrasjon 102). Før holdt motoren seg unna dem uten en egen avkrysning,
  // og da foreslo «Book line-up» ingen.
  const requirements = (requirementRows as unknown as EngineRequirement[]).map((req) => ({
    ...req,
    min_skill: req.min_skill ?? null,
    locked: req.locked ?? false,
    // Start booking er dag 1 for hver plass som ikke tar imot søknader —
    // samme regel som `startAutoBooking`. Bare for plassene starten gjelder:
    // alle på et utkast, de valgte på kortet for resten av plassene, og
    // ingen når bookeren bare ser på køen. Ellers lovet «Review queue»
    // tilbud på plasser som aldri ble startet.
    auto_started_at: mode === 'preview' && (
      show.status === 'draft' || previewStartIds?.has(req.id)
    )
      ? req.auto_started_at ?? now.toISOString()
      : req.auto_started_at,
  }))

  const { data: club } = show.club_id
    ? await admin.from('clubs').select('lineup_deadline_days').eq('id', show.club_id).maybeSingle()
    : { data: null }

  const deadlineDays = lineupDeadlineDaysFor(club, settings)
  const lineupDeadline = lineupDeadlineAt(show.date, deadlineDays)
  const rush = isRushMode({ now, showDate: show.date, deadlineDays, settings })

  // På showdagen sender motoren ingenting. Da er det bookeren som må ringe.
  const expiresAt = offerExpiresAt({ now, showDate: show.date, lineupDeadline, settings })
  if (!expiresAt) return { ok: false, reason: 'show_day' }

  const { pool, holders } = await loadCandidates(admin, show, settings)
  // Står det bare gjester på lista, må tilbudene deres likevel sjekkes.
  if (pool.length === 0 && holders.length === 0) return { ok: false, reason: 'no_candidates' }

  const [
    { data: offerRows, error: offersError },
    { data: existingSpots, error: spotsError },
    { data: excludedArtists, error: exclusionsError },
    { data: queueRows, error: queueError },
  ] = await Promise.all([
    // 'declined' må være med. Uten den faller en artist som nettopp takket
    // nei rett tilbake i kandidatlisten, og siden declineBookingOffer kjører
    // motoren med én gang, fikk de det samme showet tilbudt på nytt umiddelbart.
    //
    // 'expired' av nøyaktig samme grunn: expireStaleOffers() over her flipper
    // utløpte `sent` til `expired` i samme pass, og uten statusen her ble
    // artisten kandidat igjen sekunder senere og fikk showet tilbudt på nytt.
    admin.from('booking_offers')
      .select('id, artist_id, show_requirement_id, status, source, expires_at')
      .eq('show_id', showId)
      .in('status', ['sent', 'accepted', 'declined', 'expired']),
    admin.from('confirmed_spots')
      .select('artist_id, show_requirement_id, status, cancelled_at')
      .eq('show_id', showId),
    admin.from('show_artist_booking_exclusions').select('artist_id').eq('show_id', showId),
    admin.from('show_requirement_queue')
      .select('show_requirement_id, artist_id, position, removed')
      .in('show_requirement_id', requirements.map((req) => req.id))
      .order('position'),
  ])

  // Uten disse radene vet motoren ikke hvem som allerede har tilbud, plass
  // eller er tatt av showet — og ville sendt det til dem på nytt. Da er det
  // bedre å stå over denne runden. Køen også: uten den ville motoren sendt
  // tilbud til komikere bookeren har tatt ut.
  const lookupError = offersError ?? spotsError ?? exclusionsError ?? queueError
  if (lookupError) {
    console.error(`[Booking] Could not load offers, spots or exclusions for show ${showId}: ${lookupError.message}`)
    return { ok: false, reason: 'load_failed' }
  }

  // Forslaget skriver ikke, så det gjør i minnet det `expireStaleOffers` gjør i basen.
  const nowIso = now.toISOString()
  const existingOffers = (offerRows ?? []).map((offer) =>
    mode === 'preview' && offer.status === 'sent' && offer.expires_at && offer.expires_at < nowIso
      ? { ...offer, status: 'expired' }
      : offer,
  )

  const excludedArtistIds = new Set((excludedArtists ?? []).map((row) => row.artist_id))
  const holderById = new Map(holders.map((candidate) => [candidate.id, candidate]))
  const requirementById = new Map(requirements.map((req) => [req.id, req]))

  // Kveldens krav gjelder også tilbud som alt er ute. Klubben kan ha flyttet
  // showdatoen til en dag komikeren har markert, eller hen kan ha takket ja
  // til noe annet i mellomtiden. `pendingOffersToWithdraw` ser bare på
  // kravene til plassen, så disse legges til her — også de manuelle: at
  // komikeren ikke kan, er ikke noe bookeren kan overstyre.
  const blockedForTheEvening = new Set(
    holders.filter((candidate) => candidate.unavailable || candidate.conflicted).map((candidate) => candidate.id),
  )

  const invalidPendingOfferIds = [...new Set([
    ...pendingOffersToWithdraw({
      offers: existingOffers,
      bookableArtists: holderById,
      requirements: requirementById,
      excludedArtistIds,
    }),
    ...existingOffers
      .filter((offer) => offer.status === 'sent' && blockedForTheEvening.has(offer.artist_id))
      .map((offer) => offer.id),
  ])]

  const activeOffers = existingOffers.filter((offer) => !invalidPendingOfferIds.includes(offer.id))
  const activeSpots = (existingSpots ?? []).filter((spot) => ['confirmed', 'completed', 'paid'].includes(spot.status))

  const involved = new Set([
    ...activeOffers.map((offer) => offer.artist_id),
    ...activeSpots.map((spot) => spot.artist_id),
    ...excludedArtistIds,
  ])

  // Plasser som har hatt en komiker som falt fra, får «Ledig spot»-e-posten
  // i stedet for det vanlige tilbudet. Beskjeden er en annen: dette er en
  // kveld som allerede er planlagt, og som nå mangler noen.
  // Bare en plass som nettopp mistet noen. Uten tidsgrensen ville en
  // plass som hadde et frafall i januar sendt «Ledig spot» til alle
  // kandidater for alltid etterpå.
  const reopenedSince = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString()
  const reopenedRequirementIds = new Set(
    (existingSpots ?? [])
      .filter((spot) => spot.status === 'cancelled' && (spot.cancelled_at ?? '') >= reopenedSince)
      .map((spot) => spot.show_requirement_id),
  )

  const filled = new Map<string, number>()
  const bookedByRequirement = new Map<string, string[]>()
  for (const spot of activeSpots) {
    filled.set(spot.show_requirement_id, (filled.get(spot.show_requirement_id) ?? 0) + 1)
    bookedByRequirement.set(spot.show_requirement_id, [...(bookedByRequirement.get(spot.show_requirement_id) ?? []), spot.artist_id])
  }

  // Motorens egne tilbud og bookerens telles hver for seg — se `offerQuota`.
  const pendingAuto = new Map<string, number>()
  const pendingManual = new Map<string, number>()
  for (const offer of activeOffers) {
    if (offer.status !== 'sent' || !offer.show_requirement_id) continue
    const counts = offer.source === 'manual' ? pendingManual : pendingAuto
    counts.set(offer.show_requirement_id, (counts.get(offer.show_requirement_id) ?? 0) + 1)
  }

  const queues = new Map<string, { order: string[]; removed: Set<string> }>()
  for (const row of queueRows ?? []) {
    const queue = queues.get(row.show_requirement_id) ?? { order: [], removed: new Set<string>() }
    if (row.removed) queue.removed.add(row.artist_id)
    else queue.order.push(row.artist_id)
    queues.set(row.show_requirement_id, queue)
  }

  // Forslaget regner også på låste plasser, så bookeren kan låse dem opp i
  // dialogen og se køen. Motoren hopper over dem (`waveEntries`).
  const waveRequirements = mode === 'preview'
    ? requirements.map((req) => ({ ...req, locked: false }))
    : requirements
  const entries = waveEntries({ requirements: waveRequirements, pool, involved, filled, pendingAuto, pendingManual, now, settings, rush, queues })
    .map((entry) => ({ ...entry, req: requirementById.get(entry.requirementId) ?? entry.req }))
  const held = mode === 'run' && Boolean(show.offers_hold_until && show.offers_hold_until > now.toISOString())

  return {
    ok: true,
    plan: {
      show,
      requirements,
      held,
      excludedArtistIds,
      pool,
      entries,
      involved,
      invalidPendingOfferIds,
      reopenedRequirementIds,
      expiresAt,
      settings,
      queues,
      offers: existingOffers,
      pendingAuto,
      bookedByRequirement,
      rush,
      now,
      lineupDeadline,
    },
  }
}

// ─── Motoren ─────────────────────────────────────────────────────────────

/**
 * Sender de tilbudene showet skal ha akkurat nå.
 *
 * Reglene står i lib/booking-rules.ts og lib/booking-schedule.ts; her hentes
 * radene og skrives tilbudene. Kort fortalt:
 *
 *  1. Utløpte tilbud merkes, og ubesvarte tilbud som ikke lenger holder mål
 *     trekkes (`pendingOffersToWithdraw`).
 *  2. Hver plass får et mål for hvor mange tilbud som skal stå ute i dag —
 *     to per ledig sete dag 1, fire dag 2, opp til ti (`offerTarget`).
 *     I hastemodus, nær lineup-fristen, gjelder taket med en gang.
 *  3. Plassen med færrest kandidater velger først (`orderByScarcity`), og
 *     tilbudene deles ut i runder, så én plass ikke tømmer listen.
 *  4. Innenfor plassen følges bookerens kø fra «Review your line-up», og
 *     resten står i poengrekkefølge (`spotOrder`).
 *
 * Funksjonen kan kalles så ofte den vil — etter hvert svar, hver morgen,
 * når bookeren endrer noe. Målet gjør at ingen får flere tilbud enn bølgen
 * tilsier.
 *
 * Tilbud bookeren sendte selv (`source: 'manual'`) holder setet: motoren
 * trekker dem ikke fordi komikeren ikke matcher plassen, og sender ikke
 * setet til andre mens de venter på svar.
 */
export async function runBookingWave(showId: string) {
  const admin = createAdminClient()
  let offersCreated = 0
  let candidatesMatched = 0

  const result = await loadShowPlan(admin, showId, 'run')
  if (!result.ok) return { offersCreated, candidatesMatched }
  const { plan } = result

  if (plan.invalidPendingOfferIds.length > 0) {
    await admin
      .from('booking_offers')
      .update({ status: 'cancelled', responded_at: new Date().toISOString() })
      .in('id', plan.invalidPendingOfferIds)
  }

  // Ti minutter etter Start booking: ingenting nytt går ut ennå. Bookeren
  // kan rydde i lineupen uten at komikerne merker det. Se migrasjon 108.
  if (plan.held) return { offersCreated, candidatesMatched }

  const assignments = planOfferWave({
    entries: plan.entries,
    pool: plan.pool,
    involved: plan.involved,
    settings: plan.settings,
    queues: plan.queues,
  })

  candidatesMatched = assignments.length
  if (assignments.length === 0) return { offersCreated, candidatesMatched }

  const baseUrl = appUrl()
  const { show, expiresAt } = plan
  // Ubetalt-beskjeden i tilbudet. Feiler oppslaget, går tilbudene ut med
  // standarden (Open Spot er ubetalt) — de stoppes ikke.
  const spotTypes = await getClubSpotTypes(admin, show.club_id).catch((error) => {
    console.error('[Booking] Could not load spot types:', error)
    return null
  })
  // Alle her står allerede på klubbens liste: en søker utenfor lista må
  // godkjennes av klubben før motoren tar hen med (`poolExclusion`).
  for (const { candidate, req } of assignments) {
    const details = offerDetails(show, req, spotTypes)
    const { data: offer, error: offerError } = await admin
      .from('booking_offers')
      .insert({
        show_id: showId,
        artist_id: candidate.id,
        show_requirement_id: req.id,
        status: 'sent',
        sent_at: new Date().toISOString(),
        expires_at: expiresAt,
        fee_amount: details.feeAmount,
        currency: details.currency,
      })
      .select('id, token')
      .single()

    if (offerError || !offer) continue
    offersCreated++

    // Søknaden er besvart med tilbudet, som når bookeren trykker Approve.
    if (candidate.applied) {
      await markApplicationOffered(admin, { showId, artistId: candidate.id, requirementId: req.id, offerId: offer.id })
    }

    const email = {
      email: candidate.email,
      full_name: candidate.full_name,
      show_title: show.title,
      show_date: show.date,
      show_time: details.show_time,
      venue: details.venue,
      role_name: details.role_name,
      duration_label: details.duration_label,
      fee_label: details.fee_label,
      gig_type_label: details.gig_type_label,
      unpaid_note: details.unpaid_note,
      expires_at: expiresAt,
      token: offer.token,
      response_url: `${baseUrl}/booking-offer/${offer.token}`,
    }

    const delivery = plan.reopenedRequirementIds.has(req.id)
      ? await sendSpotAvailableEmail(email)
      : await sendBookingOfferEmail(email)

    // Tilbudet står i basen og holder setet i sju dager uansett. Gikk ikke
    // e-posten ut, ser det utenfra ut som at komikeren bare ikke svarer.
    if (!delivery.success) {
      console.error(`[Booking] Offer ${offer.token} created but the email failed: ${delivery.error}`)
    }
  }

  return { offersCreated, candidatesMatched }
}

// ─── Køen bookeren ser: «Review your line-up» ────────────────────────────

/** En komiker slik bookeren ser hen i køen: navn og nivå, aldri scoren. */
export type QueueComedian = {
  artistId: string
  name: string
  initials: string
  /** Profilbildet. Bookeren kjenner komikerne på ansiktet, ikke på initialene. */
  imageUrl: string | null
  skillLevel: SkillLevel
  /** Siste kveld i klubben, `YYYY-MM-DD`. Null = har aldri spilt der. */
  lastClubBookingDate: string | null
  /** Har søkt på showet (forslag fra søknadene). Vises som «Applied». */
  applied?: boolean
}

/** Hvor en komiker som alt er spurt på plassen, står. */
export type QueueOfferState = 'sent' | 'accepted' | 'declined' | 'expired' | 'booked'

export type LineupQueueSpot = {
  requirementId: string
  /** Plassens nummer i lineupen, 1 først. */
  position: number
  roleName: string
  minSkillLevel: SkillLevel | null
  /** Minutter på scenen. Null = ikke satt. */
  durationMinutes: number | null
  /** Hvor mange på listen som passer plassen og kan den kvelden. */
  matchCount: number
  /**
   * Hvorfor motoren ikke sender noe på plassen nå. Null = den gjør det.
   * `paused`: en komiker er tatt ut, og bookeren har ikke valgt ennå.
   */
  /** `not_started`: automatikken er ikke startet på plassen (se `unstartedSpots`). */
  note: 'paused' | 'filled' | 'not_started' | null
  /**
   * Bookeren har låst plassen. Køen regnes likevel (`nowCount` som om den var
   * åpen), så dialogen kan låse den opp og vise hvem som får tilbud.
   */
  locked: boolean
  slotsNeeded: number
  /** Tilbud som går ut nå (bølge 1, eller neste påfyll om showet er i gang). */
  nowCount: number
  /** Tilbud i tillegg i morgen, om ingen har svart. */
  tomorrowCount: number
  /** Køen: de som kan få tilbud, i den rekkefølgen de spørres. */
  queue: QueueComedian[]
  /** De som alt er spurt eller booket på plassen. Står fast øverst. */
  asked: Array<QueueComedian & { state: QueueOfferState }>
  /** Kan legges til: tatt ut av bookeren, eller langt nede i køen. */
  addable: Array<QueueComedian & { removed: boolean }>
}

export type LineupQueue =
  | {
    ok: true
    show: { date: string; venue: string | null; lineupDeadline: string; started: boolean }
    /** Nær lineup-fristen: alle tilbudene går ut på en gang. */
    rush: boolean
    spots: LineupQueueSpot[]
    /**
     * Tatt av showet («Remove from show», eller fjernet fra lineupen før).
     * Står i køene under (`queue`, `addable`) som alle andre; dialogen
     * skjuler dem, så bookeren kan angre uten en ny runde til serveren.
     */
    excluded: QueueComedian[]
  }
  | { ok: false; reason: PlanSkipReason }

/** Hvor mange komikere køen viser per plass. Resten ligger under «Add comedian». */
const MAX_QUEUE_PER_SPOT = 40

const DAY_MS = 24 * 60 * 60 * 1000

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  const letters = parts.length > 1 ? [parts[0], parts[parts.length - 1]] : parts
  return letters.map((part) => part.charAt(0).toUpperCase()).join('') || '?'
}

/**
 * Køen per plass, slik dialogen «Review your line-up» viser den.
 *
 * Regnet av `loadShowPlan` og `spotOrder`, de samme som motoren bruker — så
 * rekkefølgen bookeren ser, er rekkefølgen tilbudene går ut i. Fordelingen
 * mellom plassene (hvem som går til hvilken når de står først flere steder)
 * gjør dialogen selv med `allocateWave`, så den følger med mens bookeren
 * flytter på folk.
 */
export async function getLineupQueue(
  showId: string,
  { startSpotIds }: { startSpotIds?: string[] } = {},
): Promise<LineupQueue> {
  const admin = createAdminClient()
  const result = await loadShowPlan(admin, showId, 'preview', startSpotIds ? new Set(startSpotIds) : undefined)
  if (!result.ok) return result
  const { plan } = result

  const candidateById = new Map(plan.pool.map((candidate) => [candidate.id, candidate]))
  const toComedian = (candidate: Candidate): QueueComedian => {
    const name = candidate.stage_name?.trim() || candidate.full_name
    return {
      artistId: candidate.id,
      name,
      initials: initialsOf(name),
      imageUrl: candidate.profile_image_url,
      skillLevel: effectiveSkillLevel(candidate.score, candidate.skill_override),
      lastClubBookingDate: candidate.lastClubBookingDate,
      applied: candidate.applied,
    }
  }

  // De som alt er spurt, men har falt ut av listen (tatt av klubben, flagget),
  // står fortsatt med tilbudet sitt. Navnet hentes for dem.
  const askedIds = [...new Set([...plan.offers.map((offer) => offer.artist_id), ...plan.excludedArtistIds])]
  const missing = askedIds.filter((id) => !candidateById.has(id))
  const { data: missingRows } = missing.length > 0
    ? await admin.from('artists').select('id, full_name, stage_name, profile_image_url').in('id', missing)
    : { data: [] as Array<{ id: string; full_name: string; stage_name: string | null; profile_image_url: string | null }> }
  const missingById = new Map((missingRows ?? []).map((row) => [row.id, row]))

  const askedComedian = (artistId: string): QueueComedian => {
    const candidate = candidateById.get(artistId)
    if (candidate) return toComedian(candidate)
    const row = missingById.get(artistId)
    const name = row ? row.stage_name?.trim() || row.full_name : 'Comedian'
    return { artistId, name, initials: initialsOf(name), imageUrl: row?.profile_image_url ?? null, skillLevel: DEFAULT_SKILL_LEVEL, lastClubBookingDate: null }
  }

  const tomorrow = new Date(plan.now.getTime() + DAY_MS)

  // De som er tatt av showet, regnes med i køene her. Dialogen skjuler dem,
  // og kan vise dem igjen om bookeren angrer. De som har et tilbud eller en
  // plass på showet, er fortsatt ute.
  const involvedForQueue = new Set([...plan.involved].filter((id) =>
    !plan.excludedArtistIds.has(id)
    || plan.offers.some((offer) => offer.artist_id === id && ['sent', 'accepted'].includes(offer.status))
    || [...plan.bookedByRequirement.values()].some((ids) => ids.includes(id)),
  ))

  const spots = plan.requirements.map((req, index): LineupQueueSpot => {
    const queue = plan.queues.get(req.id)
    const entry = plan.entries.find((row) => row.requirementId === req.id)

    const eligible = plan.pool.filter((candidate) => isEligibleForSpot(candidate, req, involvedForQueue))
    const ordered = spotOrder(eligible, queue, plan.settings)
    const removed = eligible.filter((candidate) => queue?.removed.has(candidate.id))

    // Tilbudene på plassen, nyeste status per komiker. En bekreftet plass
    // vinner over tilbudet som førte til den.
    const states = new Map<string, QueueOfferState>()
    for (const offer of plan.offers) {
      if (offer.show_requirement_id !== req.id) continue
      const state = offer.status as QueueOfferState
      if (['sent', 'accepted', 'declined', 'expired'].includes(state)) states.set(offer.artist_id, state)
    }
    for (const artistId of plan.bookedByRequirement.get(req.id) ?? []) states.set(artistId, 'booked')

    let nowCount = 0
    let tomorrowCount = 0
    if (entry) {
      nowCount = entry.maxNewOffers
      const today = offerTarget({ autoStartedAt: req.auto_started_at, now: plan.now, settings: plan.settings, rush: plan.rush })
      const next = offerTarget({ autoStartedAt: req.auto_started_at, now: tomorrow, settings: plan.settings, rush: plan.rush })
      tomorrowCount = Math.max(0, (next - today) * entry.slotsNeeded)
    }

    // Seter som er tatt: bekreftede og tilbud som venter. En plass som er
    // tilbudt for hånd, har ikke stempel med vilje — den er tatt, ikke
    // «ikke startet».
    const taken = (plan.bookedByRequirement.get(req.id)?.length ?? 0)
      + plan.offers.filter((offer) => offer.show_requirement_id === req.id && offer.status === 'sent').length

    return {
      requirementId: req.id,
      position: index + 1,
      roleName: req.role_name,
      minSkillLevel: req.min_skill && req.min_skill > 1 ? req.min_skill : null,
      durationMinutes: req.duration_minutes ?? null,
      matchCount: plan.pool.filter((candidate) => isEligibleForSpot(candidate, req, new Set())).length,
      locked: req.locked,
      // Åpen for søknader er ingen grunn lenger (migrasjon 102): plassen
      // fylles som de andre, med søkerne først.
      note: req.rebook_paused_at
        ? 'paused'
        : entry
          ? null
          : req.auto_started_at || taken >= Math.max(1, req.quantity)
            ? 'filled'
            : 'not_started',
      slotsNeeded: entry?.slotsNeeded ?? 0,
      nowCount,
      tomorrowCount,
      queue: ordered.slice(0, MAX_QUEUE_PER_SPOT).map(toComedian),
      asked: [...states].map(([artistId, state]) => ({ ...askedComedian(artistId), state })),
      addable: [
        ...removed.map((candidate) => ({ ...toComedian(candidate), removed: true })),
        ...ordered.slice(MAX_QUEUE_PER_SPOT).map((candidate) => ({ ...toComedian(candidate), removed: false })),
      ],
    }
  })

  return {
    ok: true,
    show: {
      date: plan.show.date,
      // Bare navnet: dato og sted er alt bookeren trenger i dialogen (Tom, 2026-12-01).
      venue: showVenue(plan.show).venue || null,
      lineupDeadline: plan.lineupDeadline.toISOString(),
      started: ENGINE_STATUSES.includes(plan.show.status as (typeof ENGINE_STATUSES)[number]),
    },
    rush: plan.rush,
    spots,
    excluded: [...plan.excludedArtistIds]
      .filter((id) => !plan.offers.some((offer) => offer.artist_id === id && ['sent', 'accepted'].includes(offer.status)))
      .map(askedComedian),
  }
}

/** Køene fra dialogen: rekkefølgen per plass, og hvem som er tatt ut. */
export type LineupQueueInput = Record<string, { order: string[]; removed: string[] }>

/**
 * Lagrer bookerens kø.
 *
 * Bare plasser på dette showet, og bare komikere på klubbens liste. Rader for
 * komikere dialogen ikke nevner (de som ikke kan den kvelden akkurat nå),
 * står urørt: et «ta ut» skal ikke forsvinne fordi komikeren en stund ikke
 * var med i listen.
 */
export async function saveLineupQueues(showId: string, clubId: string | null, input: LineupQueueInput) {
  const admin = createAdminClient()
  const [{ data: requirementRows, error: reqError }, { data: rosterRows, error: rosterError }] = await Promise.all([
    admin.from('show_requirements').select('id').eq('show_id', showId),
    clubId
      ? admin.from('club_artists').select('artist_id').eq('club_id', clubId)
      : Promise.resolve({ data: [] as Array<{ artist_id: string }>, error: null }),
  ])
  if (reqError ?? rosterError) throw new Error((reqError ?? rosterError)!.message)

  const spotIds = new Set((requirementRows ?? []).map((row) => row.id))
  // Søkerne er med i køen (migrasjon 102), også før de står på klubbens
  // liste — de kommer dit med tilbudet.
  const applicants = await openApplicantIds(admin, showId)
  const roster = new Set([...(rosterRows ?? []).map((row) => row.artist_id), ...applicants])
  const updatedAt = new Date().toISOString()

  const rows = Object.entries(input).flatMap(([requirementId, { order, removed }]) => {
    if (!spotIds.has(requirementId)) return []
    const seen = new Set<string>()
    const queued = order.filter((id) => roster.has(id) && !seen.has(id) && seen.add(id))
    const out = removed.filter((id) => roster.has(id) && !seen.has(id) && seen.add(id))
    return [
      ...queued.map((artistId, index) => ({ show_requirement_id: requirementId, artist_id: artistId, position: index + 1, removed: false, updated_at: updatedAt })),
      // Etter alle i køen, så en som tas inn igjen, ikke hopper foran.
      ...out.map((artistId, index) => ({ show_requirement_id: requirementId, artist_id: artistId, position: queued.length + index + 1, removed: true, updated_at: updatedAt })),
    ]
  })

  if (rows.length === 0) return
  const { error } = await admin.from('show_requirement_queue').upsert(rows, { onConflict: 'show_requirement_id,artist_id' })
  if (error) throw new Error(error.message)
}

/** Valgene i dialogen som ikke er rekkefølge: hvem som er tatt av showet, og hvilke plasser som er låst. */
export type LineupQueueChoices = {
  /** Tatt av hele showet («Remove from show»). */
  excluded: string[]
  /** Tatt inn igjen etter at de var tatt av showet. */
  restored: string[]
  /** Plassen → låst eller ikke. Bare plassene bookeren endret. */
  locks: Record<string, boolean>
}

/**
 * Lagrer «Remove from show» og låsene fra dialogen.
 *
 * Den som tas av showet, havner i `show_artist_booking_exclusions` — samme
 * tabell som når bookeren fjerner noen fra lineupen. Motoren spør hen aldri
 * om dette showet, uansett plass. Den som tas inn igjen, slettes derfra.
 */
export async function saveLineupQueueChoices(showId: string, clubId: string | null, choices: LineupQueueChoices) {
  const admin = createAdminClient()
  const [{ data: requirementRows, error: reqError }, { data: rosterRows, error: rosterError }] = await Promise.all([
    admin.from('show_requirements').select('id').eq('show_id', showId),
    clubId
      ? admin.from('club_artists').select('artist_id').eq('club_id', clubId)
      : Promise.resolve({ data: [] as Array<{ artist_id: string }>, error: null }),
  ])
  if (reqError ?? rosterError) throw new Error((reqError ?? rosterError)!.message)

  const spotIds = new Set((requirementRows ?? []).map((row) => row.id))
  const applicants = await openApplicantIds(admin, showId)
  const known = new Set([...(rosterRows ?? []).map((row) => row.artist_id), ...applicants])

  const excluded = [...new Set(choices.excluded)].filter((id) => known.has(id))
  if (excluded.length > 0) {
    const { error } = await admin
      .from('show_artist_booking_exclusions')
      .upsert(
        excluded.map((artistId) => ({ show_id: showId, artist_id: artistId, reason: 'removed_from_show_in_queue' })),
        { onConflict: 'show_id,artist_id' },
      )
    if (error) throw new Error(error.message)
  }

  // Den som tas inn igjen, kan ha falt ut av klubbens liste siden. Slettingen
  // gjelder bare dette showet, så den trenger ingen sjekk mot lista.
  const restored = [...new Set(choices.restored)].filter((id) => !excluded.includes(id))
  if (restored.length > 0) {
    const { error } = await admin
      .from('show_artist_booking_exclusions')
      .delete()
      .eq('show_id', showId)
      .in('artist_id', restored)
    if (error) throw new Error(error.message)
  }

  for (const [requirementId, locked] of Object.entries(choices.locks)) {
    if (!spotIds.has(requirementId)) continue
    await setRequirementLocked(admin, showId, requirementId, locked)
  }
}

/**
 * Låser eller låser opp en plass.
 *
 * Låses en plass opp på et show i gang, begynner bølgen forfra der: ellers
 * ville en plass som sto låst i ti dager, sendt hele taket på én gang.
 * En plass automatikken aldri er startet på, får ikke noe stempel av dette.
 */
export async function setRequirementLocked(admin: Db, showId: string, requirementId: string, locked: boolean) {
  const { data: current, error: readError } = await admin
    .from('show_requirements')
    .select('locked, auto_started_at')
    .eq('id', requirementId)
    .eq('show_id', showId)
    .maybeSingle()
  if (readError) throw new Error(readError.message)
  if (!current || Boolean(current.locked) === locked) return

  const update: { locked: boolean; auto_started_at?: string } = { locked }
  if (!locked && current.auto_started_at) update.auto_started_at = new Date().toISOString()

  const { error } = await admin.from('show_requirements').update(update).eq('id', requirementId).eq('show_id', showId)
  if (error) throw new Error(error.message)
}

/**
 * Setter ventetiden før motoren sender nye tilbud på showet.
 * Se `OFFER_HOLD_MINUTES` og migrasjon 108.
 */
export async function holdOffers(showId: string, minutes = OFFER_HOLD_MINUTES) {
  const until = new Date(Date.now() + minutes * 60 * 1000).toISOString()
  const { error } = await createAdminClient().from('shows').update({ offers_hold_until: until }).eq('id', showId)
  if (error) console.error(`[Booking] Could not hold offers on show ${showId}: ${error.message}`)
}

/**
 * Showene der ventetiden er ute. Ventetiden nulles før motoren kjører, så to
 * kjøringer som overlapper, ikke begge tar showet.
 */
export async function releaseHeldShows(): Promise<string[]> {
  const admin = createAdminClient()
  const nowIso = new Date().toISOString()
  const { data, error } = await admin
    .from('shows')
    .select('id, offers_hold_until')
    .not('offers_hold_until', 'is', null)
    .lte('offers_hold_until', nowIso)
  if (error) {
    console.error(`[Booking] Could not load held shows: ${error.message}`)
    return []
  }

  const released: string[] = []
  for (const row of data ?? []) {
    const { data: claimed } = await admin
      .from('shows')
      .update({ offers_hold_until: null })
      .eq('id', row.id)
      .eq('offers_hold_until', row.offers_hold_until as string)
      .select('id')
    if ((claimed ?? []).length > 0) released.push(row.id)
  }
  return released
}
