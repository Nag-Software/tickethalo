import { formatDistanceToNowStrict } from 'date-fns'
import { createAdminClient } from '@/lib/supabase/admin'
import { requirementFeeLabel } from '@/lib/booking-spots'
import { formatArtistRole } from '@/lib/artist-roles'
import { isWaitlisted, showAvailability, spotAvailability } from '@/lib/open-spots'
import type { BookingOffer, ConfirmedSpot, ShowRequirement, ShowStatus, SubmissionSource, SubmissionStatus } from '@/types/database'

/**
 * Det søknadsfanen tegner, ferdig regnet ut på serveren.
 *
 * Fanen er en klientkomponent, og både «for 3 dager siden» og hvorfor en
 * søknad ikke kan godtas avhenger av klokka og av rader klienten ikke har.
 * Regnes det her, er det én sannhet — og ingen hydreringsfeil når minuttet
 * skifter mellom server og nettleser.
 */

type Db = ReturnType<typeof createAdminClient>

export type SubmissionItem = {
  id: string
  status: SubmissionStatus
  source: SubmissionSource
  message: string | null
  appliedLabel: string
  respondedLabel: string | null
  artist: {
    id: string
    name: string
    /** Det borgerlige navnet, når komikeren opptrer under et annet. */
    legalName: string | null
    imageUrl: string | null
    details: string[]
  }
  /** Klubben har knyttet komikeren til seg. */
  onRoster: boolean
  /**
   * Hvor søkeren hører hjemme i lista: fast komiker, gjest (migrasjon 103),
   * eller ikke på klubbens liste ennå — da tar en godkjenning hen inn.
   */
  group: SubmissionGroup
  /** Statusen på tilbudet søknaden ble til. */
  offerStatus: BookingOffer['status'] | null
  /**
   * Ubesvart søknad på en full plass. Klubben kan si nei, men ikke ja før
   * noen faller fra — da blir den en vanlig ventende søknad igjen. Se
   * `spotAvailability` i lib/open-spots.ts.
   */
  waitlist: boolean
  /** Hvorfor «Approve» er stengt. Null = kan godtas. */
  blocker: string | null
  /** Plassen bookeren ga komikeren. Bare på en godtatt søknad. */
  spotLabel: string | null
}

export type SubmissionGroup = 'regular' | 'guest' | 'new'

/** En lineup-plass bookeren kan gi en søker. */
export type SubmissionSpot = {
  requirementId: string
  position: number
  roleName: string
  feeLabel: string
  open: boolean
  quantity: number
  filled: number
}

/**
 * Søknadene på showet. Komikeren søker på showet, ikke en plass, så det er
 * én liste — og plassene bookeren kan velge blant når hen godkjenner.
 */
export type SubmissionsView = {
  spots: SubmissionSpot[]
  items: SubmissionItem[]
  /** Hver åpne plass er full. Ubesvarte søknader står da på ventelisten. */
  isFull: boolean
}

const OPEN_STATUSES: SubmissionStatus[] = ['pending', 'shortlisted']
const ACTIVE_SPOT_STATUSES = ['confirmed', 'completed', 'paid']

export async function loadSubmissions(
  db: Db,
  {
    showId,
    clubId,
    showStatus,
    currency,
    requirements,
    lineup,
    offers,
  }: {
    showId: string
    clubId: string | null
    showStatus: ShowStatus
    currency: string
    requirements: ShowRequirement[]
    lineup: ConfirmedSpot[]
    offers: BookingOffer[]
  },
): Promise<SubmissionsView> {
  const { data: submissions, error } = await db
    .from('show_submissions')
    .select('id, show_requirement_id, artist_id, source, status, message, created_at, updated_at, responded_at, booking_offer_id')
    .eq('show_id', showId)
    .order('created_at')

  if (error) throw new Error(error.message)

  const artistIds = [...new Set((submissions ?? []).map((row) => row.artist_id))]

  const [{ data: artists }, { data: reviews }] = await Promise.all([
    artistIds.length
      ? db.from('artists').select('id, full_name, stage_name, profile_image_url, city, category').in('id', artistIds)
      : Promise.resolve({ data: [] as Array<{ id: string; full_name: string; stage_name: string | null; profile_image_url: string | null; city: string | null; category: string[] | null }> }),
    artistIds.length && clubId
      ? db.from('club_artists').select('artist_id, category, booking_type').eq('club_id', clubId).in('artist_id', artistIds)
      : Promise.resolve({ data: [] as Array<{ artist_id: string; category: string[] | null; booking_type: string }> }),
  ])

  const artistById = new Map((artists ?? []).map((artist) => [artist.id, artist]))
  const reviewByArtist = new Map((reviews ?? []).map((review) => [review.artist_id, review]))
  const offerById = new Map(offers.map((offer) => [offer.id, offer]))

  const activeLineup = lineup.filter((spot) => ACTIVE_SPOT_STATUSES.includes(spot.status))
  const bookedArtists = new Set(activeLineup.map((spot) => spot.artist_id))
  const artistsWithOpenOffer = new Set(offers.filter((offer) => offer.status === 'sent').map((offer) => offer.artist_id))
  const showClosed = showStatus === 'completed' || showStatus === 'cancelled'

  const spots = [...requirements]
    .sort((left, right) => left.lineup_position - right.lineup_position)
    .map<SubmissionSpot>((requirement, index) => ({
      requirementId: requirement.id,
      position: index + 1,
      roleName: requirement.role_name,
      feeLabel: requirementFeeLabel(requirement, currency || 'NOK'),
      open: Boolean(requirement.submissions_open),
      quantity: requirement.quantity,
      filled: activeLineup.filter((spot) => spot.show_requirement_id === requirement.id).length,
    }))
  const spotById = new Map(spots.map((spot) => [spot.requirementId, spot]))

  // Ventelisten gjelder showet: ingen kan godkjennes før et av setene på de
  // åpne plassene er ledig.
  const isFull = showAvailability(
    spots.filter((spot) => spot.open).map((spot) => spotAvailability(spot)),
  ).waitlist

  const items = (submissions ?? [])
    // Ubesvarte først, eldste øverst — de har ventet lengst. Deretter de
    // behandlede, sist behandlet øverst.
    .sort((left, right) => {
      const leftOpen = OPEN_STATUSES.includes(left.status)
      const rightOpen = OPEN_STATUSES.includes(right.status)
      if (leftOpen !== rightOpen) return leftOpen ? -1 : 1
      if (leftOpen) return left.created_at.localeCompare(right.created_at)
      return (right.responded_at ?? right.updated_at).localeCompare(left.responded_at ?? left.updated_at)
    })
    .flatMap<SubmissionItem>((row) => {
      const artist = artistById.get(row.artist_id)
      if (!artist) return []

      const review = reviewByArtist.get(row.artist_id)
      const stageName = artist.stage_name?.trim()
      const roles = (review?.category ?? artist.category ?? [])
        .map((role) => formatArtistRole(role))
        .filter((role): role is string => Boolean(role))

      const waitlist = isWaitlisted({
        status: row.status,
        isFull,
        showClosed,
        alreadyBooked: bookedArtists.has(row.artist_id),
      })

      const blocker = !OPEN_STATUSES.includes(row.status)
        ? null
        : showClosed
          ? 'The show is over'
          : bookedArtists.has(row.artist_id)
            ? 'Already in the lineup'
            : isFull
              ? 'On the waitlist — the line-up is full'
              : artistsWithOpenOffer.has(row.artist_id)
                ? 'Has an offer waiting'
                : null

      const assigned = row.show_requirement_id ? spotById.get(row.show_requirement_id) : undefined

      return [{
        id: row.id,
        status: row.status,
        source: row.source,
        message: row.message?.trim() || null,
        appliedLabel: formatDistanceToNowStrict(new Date(row.created_at), { addSuffix: true }),
        respondedLabel: row.responded_at
          ? formatDistanceToNowStrict(new Date(row.responded_at), { addSuffix: true })
          : null,
        artist: {
          id: artist.id,
          name: stageName || artist.full_name,
          legalName: stageName && stageName !== artist.full_name ? artist.full_name : null,
          imageUrl: artist.profile_image_url,
          details: [artist.city, roles.slice(0, 3).join(', ')].filter((part): part is string => Boolean(part)),
        },
        onRoster: Boolean(review),
        group: !review ? 'new' : review.booking_type === 'guest' ? 'guest' : 'regular',
        offerStatus: row.booking_offer_id ? offerById.get(row.booking_offer_id)?.status ?? null : null,
        waitlist,
        blocker,
        spotLabel: row.status === 'accepted' && assigned ? `${assigned.position}. ${assigned.roleName}` : null,
      }]
    })

  return { spots, items, isFull }
}
