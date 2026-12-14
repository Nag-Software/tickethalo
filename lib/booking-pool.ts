import { hasScheduleConflict, type ArtistBooking } from '@/lib/booking-rules'
import type { BookingSettings } from '@/lib/booking-settings'
import type { ArtistGender, ClubBookingType, EnergyLevel, SkillLevel } from '@/types/database'

/**
 * Komikerne motoren kan regne på for ett show, som rene fakta.
 *
 * `loadComedianPool` i lib/booking-engine.ts henter dem fra databasen: hele
 * klubbens liste og søkerne på showet, også dem motoren ikke tar med
 * (gjester som ikke har søkt, ikke godkjente). Hvem som faktisk er
 * kandidater, og hva rotasjonen og kollisjonen sier, regnes ut her.
 *
 * Motoren og simuleringen på /superadmin/booking går begge gjennom disse
 * funksjonene. Da kan ikke simuleringen vise noe annet enn motoren gjør, og
 * superadmin kan endre vinduene og se svaret uten en ny runde til databasen.
 */

export type PoolComedian = {
  id: string
  email: string
  full_name: string
  stage_name: string | null
  profile_image_url: string | null
  gender: ArtistGender | null
  /** Klubbens roller for komikeren (eller profilens, for en søker klubben ikke har vurdert). */
  category: string[] | null
  admin_energy_level: EnergyLevel | null
  /** Klubbens score, 0–10. */
  score: number
  /** Klubbens eget valg av nivå. Null = Auto. */
  skill_override: SkillLevel | null
  booking_type: ClubBookingType
  /** Godkjent på plattformen. */
  approved: boolean
  /** Står på klubbens liste (ellers bare søker). */
  onRoster: boolean
  /** Har en åpen søknad på showet. */
  applied: boolean
  /** Har markert showdatoen som opptatt. */
  unavailable: boolean
  /** Bekreftede plasser samme dato, uansett klubb. */
  sameDayBookings: ArtistBooking[]
  /** Bekreftede plasser i samme klubb, andre show, rundt showdatoen. */
  clubBookings: Array<{ show_id: string; date: string }>
  /**
   * Ubesvarte tilbud på klubbens andre kommende show, uansett hvem som sendte
   * dem. Se `atOpenOfferCap`. Mangler = 0 (simuleringen).
   */
  openClubOffers?: number
}

export type PoolShow = { id: string; date: string; start_time: string | null }

/** Hvorfor motoren aldri ser komikeren på dette showet. Null = kandidat. */
export type PoolExclusion = 'not_approved' | 'needs_approval' | 'guest'

export function poolExclusion(comedian: Pick<PoolComedian, 'approved' | 'onRoster' | 'booking_type' | 'applied'>): PoolExclusion | null {
  if (!comedian.approved) return 'not_approved'
  // En søker utenfor klubbens liste må godkjennes av klubben først (Approve
  // på Applications). Ellers kunne auto-bookeren sende et tilbud til en
  // klubben aldri har sett, og legge hen på lista i samme slag.
  if (!comedian.onRoster) return 'needs_approval'
  // Gjester er med bare på show de har søkt på (migrasjon 103).
  if (comedian.booking_type === 'guest' && !comedian.applied) return 'guest'
  return null
}

/**
 * Kan et tilbud som alt er ute bli stående? Bredere enn `poolExclusion`, som
 * bare avgjør hvem som får *nye* tilbud: en gjest med et ubesvart tilbud er
 * ikke lenger søker (søknaden er besvart med tilbudet), men tilbudet skal
 * ikke trekkes av den grunn. Det gjelder også tilbud klubben sendte for hånd.
 */
export function canHoldOffer(comedian: Pick<PoolComedian, 'approved' | 'onRoster'>): boolean {
  return comedian.approved && comedian.onRoster
}

/**
 * Har komikeren så mange ubesvarte tilbud i klubben at motoren ikke sender
 * flere? Gjelder bare nye tilbud fra motoren — et tilbud som alt er ute,
 * står, og bookeren kan alltid sende selv. Databasen håndhever det samme
 * taket (migrasjon 108), så to kjøringer samtidig ikke kan gå forbi det.
 */
export function atOpenOfferCap(
  comedian: Pick<PoolComedian, 'openClubOffers'>,
  settings: Pick<BookingSettings, 'max_open_offers_per_comedian'>,
): boolean {
  const cap = settings.max_open_offers_per_comedian
  return cap > 0 && (comedian.openClubOffers ?? 0) >= cap
}

function addDays(date: string, days: number): string {
  const base = Date.parse(`${date}T00:00:00Z`)
  if (Number.isNaN(base)) return date
  return new Date(base + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

/** Rotasjon og siste kveld i klubben, slik køen ser dem. */
export function rotationFacts(
  comedian: Pick<PoolComedian, 'clubBookings'>,
  show: PoolShow,
  settings: Pick<BookingSettings, 'rotation_window_days'>,
): { clubBookingsInWindow: number; lastClubBookingDate: string | null } {
  const windowStart = addDays(show.date, -settings.rotation_window_days)
  const windowEnd = addDays(show.date, settings.rotation_window_days)
  let count = 0
  let last: string | null = null

  for (const booking of comedian.clubBookings) {
    if (booking.show_id === show.id) continue
    if (booking.date >= windowStart && booking.date <= windowEnd) count += 1
    if (booking.date <= show.date && (!last || booking.date > last)) last = booking.date
  }

  return { clubBookingsInWindow: count, lastClubBookingDate: last }
}

export function isConflicted(
  comedian: Pick<PoolComedian, 'sameDayBookings'>,
  show: PoolShow,
  settings: Pick<BookingSettings, 'conflict_window_hours'>,
): boolean {
  return hasScheduleConflict({
    showId: show.id,
    date: show.date,
    startTime: show.start_time,
    bookings: comedian.sameDayBookings,
    conflictWindowHours: settings.conflict_window_hours,
  })
}

/** Kandidaten motoren regner på, fra fakta og innstillingene. */
export function toCandidate<T extends PoolComedian>(comedian: T, show: PoolShow, settings: BookingSettings) {
  return {
    id: comedian.id,
    email: comedian.email,
    full_name: comedian.full_name,
    stage_name: comedian.stage_name,
    profile_image_url: comedian.profile_image_url,
    admin_energy_level: comedian.admin_energy_level,
    gender: comedian.gender,
    category: comedian.category,
    score: comedian.score,
    skill_override: comedian.skill_override,
    applied: comedian.applied,
    openClubOffers: comedian.openClubOffers ?? 0,
    unavailable: comedian.unavailable,
    conflicted: isConflicted(comedian, show, settings),
    ...rotationFacts(comedian, show, settings),
  }
}
