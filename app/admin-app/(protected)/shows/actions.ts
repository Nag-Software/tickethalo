'use server'

import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { showDates } from '@/lib/show-series'
import { createShow } from '@/lib/actions/shows'
import { copyTicketTypes } from '@/lib/ticket-types-copy'
import { acceptBookingOfferById, automateFullbookedShow, cancelConfirmedSpotForOffer, runAutomaticBookingForShow, sendManualBookingOffer, startAutoBooking } from '@/lib/actions/booking'
import { publishShow } from '@/lib/show-publish'
import { parseDuration } from '@/lib/spot-duration'
import {
  getLineupQueue,
  holdOffers,
  saveLineupQueueChoices,
  saveLineupQueues,
  setRequirementLocked,
  type LineupQueue,
  type LineupQueueChoices,
  type LineupQueueInput,
} from '@/lib/booking-engine'
import { runAfterResponse } from '@/lib/background'
import { notifyClubWaitlist } from '@/lib/waitlist'
import { assertOfferAccess, assertRequirementAccess, assertShowAccess, assertSpotAccess, getDefaultClubIdForAdmin } from '@/lib/club-auth'
import { canReviewShow, savePerformanceReview } from '@/lib/artist-reviews'
import { rollBackIfSeatWasTaken } from '@/lib/booking-seats'
import { toSkillLevel, PERFORMANCE_RATINGS } from '@/lib/artist-score'
import type { PerformanceRating } from '@/types/database'
import { assertArtistBookableForShow } from '@/lib/club-artists'
import { canonicalRoleLabel } from '@/lib/artist-roles'
import { defaultLineupSpots } from '@/lib/lineup-defaults'
import { getClubSpotTypes } from '@/lib/spot-types-data'
import { normalizeCurrency } from '@/lib/currencies'
import { MARKETING_DESIGN_BUCKET, sanitizeStorageFileName } from '@/lib/marketing/storage'
import { getAuthUser, getSessionProfile } from '@/lib/session'
import { refundShow } from '@/lib/refunds'
import { resolveShowVenue, venueSelectionFromForm } from '@/lib/show-venue-write'
import {
  collectShowCancellationNotice,
  notifyAddedToLineup,
  notifyOfferWithdrawn,
  notifyRemovedFromLineup,
  requirementOccupants,
  sendShowCancellationNotices,
} from '@/lib/lineup-notices'
import {
  CheckoutSessionExpiryError,
  checkShowDetailsChange,
  deleteShowBlockedMessage,
  earliestOutstandingSaleAt,
  expireOpenCheckoutSessions,
  getShowSalesOverview,
  getShowSalesSummary,
  hasOutstandingSales,
  hasRefundableSales,
  isTicketSalesStopped,
  resumeTicketSales,
  stopSalesBeforeDeletion,
  stopTicketSales,
  toShowSalesOverviewDto,
  type ShowSalesOverviewDto,
} from '@/lib/show-sales'
import { ticketSalesState } from '@/lib/ticket-sales'
import { ticketPriceError } from '@/lib/tickets'
import { noteLineupChange } from '@/lib/lineup-messages'
import { normalizeGigTypes } from '@/lib/gig-types'
import { unstartedSpots } from '@/lib/booking-rules'
import { requirementEnergyFrom } from '@/lib/energy'
import type { BookingOfferStatus, MarketingDesignFileType, MarketingDesignKind, RequirementCompensationType, RequirementEnergy, RequirementGender, SkillLevel } from '@/types/database'

export type ManualSpotActionState = {
  status: 'idle' | 'success' | 'error'
  message: string | null
  submittedAt: number | null
}

function manualSpotState(status: ManualSpotActionState['status'], message: string): ManualSpotActionState {
  return { status, message, submittedAt: Date.now() }
}

function optionalText(value: FormDataEntryValue | null) {
  const text = String(value ?? '').trim()
  return text.length > 0 ? text : null
}

function optionalInteger(value: FormDataEntryValue | null) {
  const text = String(value ?? '').trim()
  return text.length > 0 ? Number(text) : null
}

function optionalMoneyToMinor(value: FormDataEntryValue | null) {
  const text = String(value ?? '').trim().replace(',', '.')
  return text.length > 0 ? Math.round(Number(text) * 100) : null
}

function optionalDecimal(value: FormDataEntryValue | null) {
  const text = String(value ?? '').trim().replace(',', '.')
  return text.length > 0 ? Number(text) : null
}

function optionalCompensationType(value: FormDataEntryValue | null): RequirementCompensationType | null {
  return value === 'fixed' || value === 'percent' ? value : null
}

/**
 * En feil bookeren skal lese: ugyldig prosent, sprengt honorarpott. Next
 * skjuler meldingen på feil som kastes fra en server action i produksjon
 * («An error occurred in the Server Components render …»), så disse må
 * tilbake som verdi. Databasefeil og tilgangsfeil kastes fortsatt — de er
 * våre, og den generelle meldingen er riktig for dem.
 */
class RequirementInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RequirementInputError'
  }
}

export type RequirementActionResult = { ok: true } | { ok: false; error: string }

async function runRequirementAction(work: () => Promise<void>): Promise<RequirementActionResult> {
  try {
    await work()
    return { ok: true }
  } catch (error) {
    if (error instanceof RequirementInputError) return { ok: false, error: error.message }
    throw error
  }
}

/**
 * Taket for hvor mye av billettinntekten lineupen kan love bort.
 *
 * Det er klubbens `artist_share_bps` — den samme potten honorar-kjøringen
 * fordeler etter showet (migrasjon 035/036). Sto grensen på 100 % her, kunne
 * en booker avtale mer enn det som faktisk blir utbetalt, og prosentene ble
 * skalert ned uten at noen hadde sagt det.
 */
async function artistSharePercent(showId: string) {
  const db = createAdminClient()
  const { data: show } = await db.from('shows').select('club_id').eq('id', showId).maybeSingle()
  if (!show?.club_id) return 100

  const { data: club } = await db
    .from('clubs')
    .select('artist_share_bps')
    .eq('id', show.club_id)
    .maybeSingle()

  return (club?.artist_share_bps ?? 10000) / 100
}

/**
 * Prosenten gjelder per spot, ikke per krav — honorarkjøringen regner
 * `net × percent` for hver bekreftede spot (`computeShowFees`). Et krav med
 * to plasser på 20 % lover derfor bort 40 %, og telles slik her.
 */
function percentCommitted(requirement: { compensation_type: string | null; compensation_percent: number | null; quantity: number | null }) {
  if (requirement.compensation_type !== 'percent') return 0
  return Number(requirement.compensation_percent ?? 0) * Math.max(1, requirement.quantity ?? 1)
}

async function ensurePercentAllocationWithinLimit(
  showId: string,
  /** Uten `quantity` beholdes antallet kravet allerede har — honorar-editoren endrer bare satsen. */
  next: { compensation_percent: number | null; quantity?: number },
  reqId?: string
) {
  if (next.compensation_percent == null) {
    return
  }

  const db = createAdminClient()
  const { data, error } = await db
    .from('show_requirements')
    .select('id, compensation_type, compensation_percent, quantity')
    .eq('show_id', showId)

  if (error) {
    throw new Error(error.message)
  }

  const currentTotal = (data ?? []).reduce((sum, requirement) => {
    if (reqId && requirement.id === reqId) {
      return sum
    }
    return sum + percentCommitted(requirement)
  }, 0)

  const existingQuantity = reqId ? (data ?? []).find((requirement) => requirement.id === reqId)?.quantity : null
  const quantity = Math.max(1, next.quantity ?? existingQuantity ?? 1)

  const limit = await artistSharePercent(showId)
  const nextTotal = currentTotal + next.compensation_percent * quantity
  if (nextTotal > limit + 0.0001) {
    throw new RequirementInputError(
      `Total percentage for the lineup cannot exceed ${limit}% of ticket sales (this would make it ${Math.round(nextTotal * 10) / 10}%).`,
    )
  }
}

async function nextLineupPosition(showId: string) {
  const db = createAdminClient()
  const { data, error } = await db
    .from('show_requirements')
    .select('lineup_position')
    .eq('show_id', showId)
    .order('lineup_position', { ascending: false })
    .limit(1)

  if (error) {
    throw new Error(error.message)
  }

  return Math.max(1, (data?.[0]?.lineup_position ?? 0) + 1)
}

async function normalizeRequirementPositions(showId: string) {
  const db = createAdminClient()
  const { data, error } = await db
    .from('show_requirements')
    .select('id')
    .eq('show_id', showId)
    .order('lineup_position')
    .order('created_at')

  if (error) {
    throw new Error(error.message)
  }

  const results = await Promise.all(
    (data ?? []).map((requirement, index) =>
      db
        .from('show_requirements')
        .update({ lineup_position: index + 1 })
        .eq('id', requirement.id)
        .eq('show_id', showId)
    )
  )

  const firstError = results.find((result) => result.error)?.error
  if (firstError) {
    throw new Error(firstError.message)
  }
}

function assertValidCompensation(percent: number | null, amount: number | null) {
  if (percent != null && (Number.isNaN(percent) || percent < 0 || percent > 100)) {
    throw new RequirementInputError('Percentage must be between 0 and 100.')
  }

  if (amount != null && (Number.isNaN(amount) || amount < 0)) {
    throw new RequirementInputError('A fixed amount must be 0 or higher.')
  }
}

/**
 * Minste skill level fra skjemaet (1–6). 1 lagres som null: «1 or higher» er
 * det samme som ingen grense, og én måte å si det på holder.
 */
function optionalSkillLevel(value: unknown): SkillLevel | null {
  const level = toSkillLevel(value)
  return level && level > 1 ? level : null
}

async function getRequirementWriteInput(formData: FormData, showId: string) {
  const compensationType = optionalCompensationType(formData.get('compensation_type'))
  const compensationAmount = compensationType === 'fixed'
    ? optionalMoneyToMinor(formData.get('compensation_amount'))
    : null
  const compensationPercent = compensationType === 'percent'
    ? optionalDecimal(formData.get('compensation_percent'))
    : null

  assertValidCompensation(compensationPercent, compensationAmount)
  const duration = requirementDurationFromForm(formData.get('duration_minutes'))

  return {
    role_name: canonicalRoleLabel(String(formData.get('role_name') ?? '').trim()) ?? '',
    quantity: Math.max(1, Number(formData.get('quantity') ?? 1)),
    lineup_position: Math.max(1, Number(formData.get('lineup_position') ?? (await nextLineupPosition(showId)))),
    energy_level: requirementEnergyFrom(formData.get('energy_level')),
    required_gender: ((formData.get('required_gender') as RequirementGender | null) ?? 'any'),
    min_skill: optionalSkillLevel(formData.get('min_skill')),
    compensation_type: compensationType,
    compensation_amount: compensationAmount,
    compensation_percent: compensationPercent,
    // Bare når skjemaet har feltet. Knappene som legger til eller dupliserer
    // en plass uten varighet, skal ikke nulle en som alt er satt.
    ...(formData.has('duration_minutes') ? { duration_minutes: duration } : {}),
  }
}

function requirementDurationFromForm(value: FormDataEntryValue | null) {
  try {
    return parseDuration(value)
  } catch (error) {
    throw new RequirementInputError((error as Error).message)
  }
}

function scheduleShowAutomation(showId: string, reason: string) {
  runAfterResponse(`show-automation-${reason}-${showId}`, async () => {
    await runAutomaticBookingForShow(showId)
    revalidatePath(`/admin-app/shows/${showId}`)
    revalidatePath('/admin-app/bookings')
    revalidatePath('/admin-app')
  })
}

function scheduleFullbookedAutomation(showId: string, reason: string) {
  runAfterResponse(`fullbooked-automation-${reason}-${showId}`, async () => {
    await automateFullbookedShow(showId)
    revalidatePath(`/admin-app/shows/${showId}`)
    revalidatePath('/admin-app/marketing')
    revalidatePath('/admin-app')
  })
}

async function excludeArtistFromAutomaticBooking(
  db: ReturnType<typeof createAdminClient>,
  showId: string,
  artistId: string,
  reason: string,
) {
  const { error } = await db
    .from('show_artist_booking_exclusions')
    .upsert({ show_id: showId, artist_id: artistId, reason }, { onConflict: 'show_id,artist_id' })

  if (error) throw new Error(error.message)
}

/**
 * Opphever eksklusjonen igjen.
 *
 * Eksklusjonsraden betyr «admin tok denne artisten av showet». Velger admin
 * artisten på nytt, er det grepet angret — da skal ikke et gammelt spor stå
 * og holde automatikken unna samme person.
 */
async function clearArtistBookingExclusion(
  db: ReturnType<typeof createAdminClient>,
  showId: string,
  artistId: string,
) {
  const { error } = await db
    .from('show_artist_booking_exclusions')
    .delete()
    .eq('show_id', showId)
    .eq('artist_id', artistId)

  if (error) throw new Error(error.message)
}

/**
 * Kopierer markedsføringsfilene fra showet som klones.
 *
 * Bare filer som ligger *på* showet kopieres. Malene i klubbens bibliotek er
 * felles allerede, så de skal deles — ikke dupliseres. Peker det klonede
 * showet på en biblioteksmal, arver det nye showet samme peker.
 */
async function cloneMarketingDesigns(
  db: ReturnType<typeof createAdminClient>,
  templateShowId: string,
  newShowId: string,
) {
  const [{ data: templateShow }, { data: newShow }, { data: templateDesigns }] = await Promise.all([
    db.from('shows').select('selected_marketing_design_id').eq('id', templateShowId).single(),
    db.from('shows').select('club_id').eq('id', newShowId).single(),
    db
      .from('show_marketing_designs')
      .select('id, label, file_url, file_path, file_name, mime_type, file_type, file_size, kind, slot_count, width, height')
      .eq('show_id', templateShowId)
      .order('created_at'),
  ])

  const clubId = newShow?.club_id ?? null

  const selectedId = templateShow?.selected_marketing_design_id ?? null
  const selectedIsShowScoped = (templateDesigns ?? []).some((design) => design.id === selectedId)

  // Biblioteksmalen kopieres ikke — den arves som den er.
  let selectedMarketingDesignId: string | null =
    selectedId && !selectedIsShowScoped ? selectedId : null

  if (!templateDesigns?.length) {
    if (selectedMarketingDesignId) {
      const { error } = await db
        .from('shows')
        .update({ selected_marketing_design_id: selectedMarketingDesignId })
        .eq('id', newShowId)

      if (error) throw new Error(error.message)
    }
    return
  }

  for (const design of templateDesigns) {
    const safeName = sanitizeStorageFileName(design.file_name)
    const nextPath = `${newShowId}/${crypto.randomUUID()}-${safeName}`
    let filePath = design.file_path
    let fileUrl = design.file_url

    const { error: copyError } = await db.storage
      .from(MARKETING_DESIGN_BUCKET)
      .copy(design.file_path, nextPath)

    if (copyError) throw new Error('Could not copy the design files from the show being cloned.')

    filePath = nextPath
    const { data: urlData } = db.storage.from(MARKETING_DESIGN_BUCKET).getPublicUrl(nextPath)
    fileUrl = urlData.publicUrl

    const { data: clonedDesign, error } = await db
      .from('show_marketing_designs')
      .insert({
        show_id: newShowId,
        club_id: clubId,
        label: design.label,
        file_url: fileUrl,
        file_path: filePath,
        file_name: design.file_name,
        mime_type: design.mime_type,
        file_type: design.file_type as MarketingDesignFileType,
        file_size: design.file_size,
        kind: design.kind as MarketingDesignKind,
        slot_count: design.slot_count,
        width: design.width,
        height: design.height,
      })
      .select('id')
      .single()

    if (error) throw new Error(error.message)

    if (design.id === selectedId) {
      selectedMarketingDesignId = clonedDesign.id
    }
  }

  if (selectedMarketingDesignId) {
    const { error } = await db
      .from('shows')
      .update({ selected_marketing_design_id: selectedMarketingDesignId })
      .eq('id', newShowId)

    if (error) throw new Error(error.message)
  }
}

/**
 * Legger standardoppsettet inn i lineupen på et nytt show.
 *
 * Radene er vanlige krav — bookeren døper om, endrer honorar eller sletter
 * dem fra Lineup-fanen. Se `defaultLineupSpots` for selve oppsettet.
 */
export async function createShowAction(formData: FormData) {
  let dates: string[]
  try { dates = showDates(formData) } catch (error) { return { error: actionErrorMessage(error) } }
  const clubId = await getDefaultClubIdForAdmin()
  const venue = await resolveShowVenue(createAdminClient(), clubId, venueSelectionFromForm(formData))
  const input = {
    title: formData.get('title') as string,
    description: (formData.get('description') as string) || undefined,
    dates,
    start_time: (formData.get('start_time') as string) || undefined,
    end_time: (formData.get('end_time') as string) || undefined,
    ...venue,
    capacity: formData.get('capacity') ? Number(formData.get('capacity')) : undefined,
    ticket_price: formData.get('ticket_price') ? Math.round(Number(formData.get('ticket_price')) * 100) : undefined,
    currency: (formData.get('currency') as string) || 'NOK',
    club_id: clubId,
  }

  // Skjemaet stopper en for lav pris selv (`min`); dette er for det som
  // kommer utenom.
  const priceError = ticketPriceError(input.ticket_price, input.currency)
  if (priceError) throw new Error(priceError)

  const shows = await createShow(input)
  const db = createAdminClient()
  const types = await getClubSpotTypes(db, clubId)
  const spots = defaultLineupSpots(types.length ? types : undefined)
  const { error } = await db.from('show_requirements').insert(
    shows.flatMap(show => spots.map(spot => ({ show_id: show.id, ...spot }))),
  )
  if (error) return { error: 'Drafts created, but the default lineup could not be added. Check Shows before retrying.' }
  const [show] = shows
  // Standardoppsettet er det første bookeren skal se på — ikke oversikten.
  redirect(`/admin-app/shows/${show.id}?tab=lineup`)
}

export async function cloneShowAction(formData: FormData) {
  let dates: string[]
  try { dates = showDates(formData) } catch (error) { return { error: actionErrorMessage(error) } }
  const templateId = formData.get('template_id') as string
  await assertShowAccess(templateId)
  const clubId = await getDefaultClubIdForAdmin()
  const db = createAdminClient()
  const venue = await resolveShowVenue(db, clubId, venueSelectionFromForm(formData))

  // Create the new show
  const shows = await createShow({
    title: formData.get('title') as string,
    dates,
    start_time: optionalText(formData.get('start_time')) ?? undefined,
    end_time: optionalText(formData.get('end_time')) ?? undefined,
    ...venue,
    capacity: optionalInteger(formData.get('capacity')) ?? undefined,
    currency: optionalText(formData.get('currency')) ?? 'NOK',
    club_id: clubId,
  })

  const { data: template } = await db.from('shows').select('gig_types').eq('id', templateId).maybeSingle()
  const templateGigTypes = normalizeGigTypes(template?.gig_types)
  const ids = shows.map(show => show.id)
  if (templateGigTypes.length > 0) {
    const { error } = await db.from('shows').update({ gig_types: templateGigTypes }).in('id', ids)
    if (error) return { error: 'Drafts created, but the gig types could not be copied. Check Shows before retrying.' }
  }

  // Collect requirements from indexed form fields (req_0_*, req_1_*, …)
  const newReqs: Array<{
    role_name: string
    quantity: number
    lineup_position: number
    energy_level: RequirementEnergy
    required_gender: RequirementGender
    min_skill: SkillLevel | null
    duration_minutes: number | null
    compensation_type: RequirementCompensationType | null
    compensation_amount: number | null
    compensation_percent: number | null
  }> = []

  let i = 0
  while (formData.has(`req_${i}_role_name`)) {
    const roleName = canonicalRoleLabel(String(formData.get(`req_${i}_role_name`) ?? '').trim())
    if (roleName) {
      const compensationType = optionalCompensationType(formData.get(`req_${i}_compensation_type`))
      newReqs.push({
        role_name: roleName,
        quantity: Math.max(1, Number(formData.get(`req_${i}_quantity`) ?? 1)),
        lineup_position: Math.max(1, Number(formData.get(`req_${i}_lineup_position`) ?? (i + 1))),
        energy_level: requirementEnergyFrom(formData.get(`req_${i}_energy_level`)),
        required_gender: ((formData.get(`req_${i}_required_gender`) as RequirementGender | null) ?? 'any'),
        min_skill: optionalSkillLevel(formData.get(`req_${i}_min_skill`)),
        duration_minutes: requirementDurationFromForm(formData.get(`req_${i}_duration_minutes`)),
        compensation_type: compensationType,
        compensation_amount: compensationType === 'fixed' ? optionalMoneyToMinor(formData.get(`req_${i}_compensation_amount`)) : null,
        compensation_percent: compensationType === 'percent' ? optionalDecimal(formData.get(`req_${i}_compensation_percent`)) : null,
      })
    }
    i++
  }

  // If no requirements in form, copy from template
  if (newReqs.length === 0) {
    const { data: templateReqs } = await db
      .from('show_requirements')
      .select('role_name, quantity, lineup_position, energy_level, required_gender, min_skill, duration_minutes, compensation_type, compensation_amount, compensation_percent')
      .eq('show_id', templateId)
      .order('lineup_position')
      .order('created_at')
    for (const r of templateReqs ?? []) {
      newReqs.push({
        role_name: canonicalRoleLabel(r.role_name) ?? r.role_name,
        quantity: r.quantity,
        lineup_position: r.lineup_position,
        energy_level: r.energy_level as RequirementEnergy,
        required_gender: ((r as { required_gender?: string }).required_gender as RequirementGender | undefined) ?? 'any',
        min_skill: optionalSkillLevel(r.min_skill),
        duration_minutes: r.duration_minutes ?? null,
        compensation_type: (r.compensation_type as RequirementCompensationType | null) ?? null,
        compensation_amount: r.compensation_amount,
        compensation_percent: r.compensation_percent,
      })
    }
  }

  try {
    const spots = newReqs.length ? newReqs : defaultLineupSpots(await getClubSpotTypes(db, clubId))
    const { error } = await db.from('show_requirements').insert(
      ids.flatMap(show_id => spots.map(spot => ({ ...spot, show_id }))),
    )
    if (error) throw new Error(error.message)
    for (let i = 0; i < ids.length; i += 4) {
      await Promise.all(ids.slice(i, i + 4).map(id => Promise.all([
        copyTicketTypes(templateId, id),
        cloneMarketingDesigns(db, templateId, id),
      ])))
    }
  } catch (error) {
    console.error('[Shows] Draft setup failed', error)
    return { error: 'Drafts created, but some details could not be copied. Check Shows before retrying.' }
  }
  const [show] = shows
  redirect(`/admin-app/shows/${show.id}?tab=lineup`)
}

export async function addRequirementAction(formData: FormData): Promise<RequirementActionResult> {
  const showId = formData.get('show_id') as string
  await assertShowAccess(showId)
  const db = createAdminClient()

  return runRequirementAction(async () => {
    const input = await getRequirementWriteInput(formData, showId)

    await ensurePercentAllocationWithinLimit(showId, input)

    // En plass som legges til i et show som allerede er i gang, skal ikke
    // vente på neste Start booking. Bølgen begynner nå, på dag 1.
    const [{ data: show }, { data: openSpot }] = await Promise.all([
      db.from('shows').select('status').eq('id', showId).maybeSingle(),
      // Søknadene er åpne eller stengte for hele showet; den nye plassen følger.
      db.from('show_requirements').select('id').eq('show_id', showId).eq('submissions_open', true).limit(1).maybeSingle(),
    ])
    const live = show?.status === 'booking' || show?.status === 'fullbooked' || show?.status === 'published'

    const { error } = await db.from('show_requirements').insert({
      show_id: showId,
      ...input,
      submissions_open: Boolean(openSpot),
      auto_started_at: live ? new Date().toISOString() : null,
    })

    if (error) throw new Error(error.message)
    if (live) scheduleShowAutomation(showId, 'requirement-added')
    revalidatePath(`/admin-app/shows/${showId}`)
  })
}

/**
 * Køen per plass til «Review your line-up».
 *
 * Bare navn, nivå og når komikeren spilte her sist går til nettleseren.
 * Scoren blir på serveren — se `getLineupQueue` i lib/booking-engine.ts.
 */
export async function getLineupQueueAction(showId: string, startSpotIds?: string[]): Promise<LineupQueue> {
  await assertShowAccess(showId)
  return getLineupQueue(showId, { startSpotIds })
}

/** De av `spotIds` på showet som fortsatt står ustartet med ledige seter. Se `unstartedSpots`. */
async function stillUnstartedSpots(db: ReturnType<typeof createAdminClient>, showId: string, spotIds: string[]) {
  const [{ data: rows, error }, { data: spots }, { data: offers }] = await Promise.all([
    db.from('show_requirements')
      .select('id, quantity, submissions_open, auto_started_at, rebook_paused_at, locked')
      .eq('show_id', showId)
      .in('id', spotIds),
    db.from('confirmed_spots')
      .select('show_requirement_id')
      .eq('show_id', showId)
      .in('status', ['confirmed', 'completed', 'paid']),
    db.from('booking_offers')
      .select('show_requirement_id')
      .eq('show_id', showId)
      .eq('status', 'sent'),
  ])
  if (error) throw new Error(error.message)

  const taken = new Map<string, number>()
  for (const row of [...(spots ?? []), ...(offers ?? [])]) {
    if (!row.show_requirement_id) continue
    taken.set(row.show_requirement_id, (taken.get(row.show_requirement_id) ?? 0) + 1)
  }
  return unstartedSpots(
    (rows ?? []).map((row) => ({
      id: row.id,
      quantity: row.quantity,
      submissions_open: Boolean(row.submissions_open),
      auto_started_at: row.auto_started_at ?? null,
      rebook_paused_at: row.rebook_paused_at ?? null,
    })),
    taken,
  ).map((row) => row.id)
}

/** `spot_ids` fra kortet for resten av plassene: kommaliste med id-er. Null = alle. */
function spotIdsFromForm(value: FormDataEntryValue | null): string[] | null {
  const ids = String(value ?? '').split(',').map((id) => id.trim()).filter(Boolean)
  return ids.length > 0 ? ids : null
}

/**
 * Køene fra dialogen: `{ [plass-id]: { order: [...], removed: [...] } }`.
 *
 * Alt annet enn den formen gir null, og da starter bookingen som før uten
 * kø. Hvilke plasser og komikere som faktisk lagres, avgjør
 * `saveLineupQueues`.
 */
function lineupQueuesFromForm(value: FormDataEntryValue | null): LineupQueueInput | null {
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    const parsed: unknown = JSON.parse(value)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const queues: LineupQueueInput = {}
    for (const [requirementId, queue] of Object.entries(parsed as Record<string, unknown>)) {
      const { order, removed } = (queue ?? {}) as { order?: unknown; removed?: unknown }
      if (!Array.isArray(order) || !Array.isArray(removed)) return null
      queues[requirementId] = {
        order: order.filter((id): id is string => typeof id === 'string'),
        removed: removed.filter((id): id is string => typeof id === 'string'),
      }
    }
    return queues
  } catch {
    return null
  }
}

/** «Remove from show» og låsene fra dialogen. Mangler feltet, er ingenting endret. */
function lineupChoicesFromForm(value: FormDataEntryValue | null): LineupQueueChoices {
  const empty: LineupQueueChoices = { excluded: [], restored: [], locks: {} }
  if (typeof value !== 'string' || !value.trim()) return empty
  try {
    const parsed = JSON.parse(value) as { excluded?: unknown; restored?: unknown; locks?: unknown }
    const ids = (list: unknown) => Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : []
    const locks: Record<string, boolean> = {}
    if (parsed.locks && typeof parsed.locks === 'object' && !Array.isArray(parsed.locks)) {
      for (const [id, locked] of Object.entries(parsed.locks as Record<string, unknown>)) {
        if (typeof locked === 'boolean') locks[id] = locked
      }
    }
    return { excluded: ids(parsed.excluded), restored: ids(parsed.restored), locks }
  } catch {
    return empty
  }
}

/**
 * Lagrer køen på et show som er i gang.
 *
 * Motoren kjøres etterpå: er en komiker tatt ut eller flyttet opp, kan det
 * endre hvem som står for tur — og plassen skal ikke vente til i morgen.
 */
export async function saveLineupQueueAction(formData: FormData) {
  const showId = formData.get('show_id') as string
  const show = await assertShowAccess(showId)
  const queues = lineupQueuesFromForm(formData.get('queues'))
  if (!queues) throw new Error('The queue could not be read. Open it again and retry.')

  await saveLineupQueues(showId, show.club_id ?? null, queues)
  await saveLineupQueueChoices(showId, show.club_id ?? null, lineupChoicesFromForm(formData.get('choices')))
  // Ti minutter før noe går ut, så bookeren rekker å rette opp. Se migrasjon 108.
  await holdOffers(showId)
  scheduleShowAutomation(showId, 'queue-saved')
  revalidatePath(`/admin-app/shows/${showId}`)
  return { ok: true as const }
}

export async function startBookingAction(formData: FormData) {
  const showId = formData.get('show_id') as string
  const show = await assertShowAccess(showId)
  const db = createAdminClient()
  const queues = lineupQueuesFromForm(formData.get('queues'))

  const { data: reqs, error: reqError } = await db
    .from('show_requirements')
    .select('id, role_name, compensation_type, compensation_amount, compensation_percent, quantity')
    .eq('show_id', showId)

  if (reqError) throw new Error(reqError.message)
  if (!reqs || reqs.length === 0) throw new Error('Add at least one lineup spot before starting booking.')

  for (const req of reqs) {
    if (!req.role_name?.trim()) throw new Error('Every lineup spot must have a role name.')
    // En fast avtale uten beløp ga tilbud med «Fixed fee» og ingenting mer.
    if (req.compensation_type === 'fixed' && req.compensation_amount == null) {
      throw new Error('Every lineup spot must have an amount or a percentage.')
    }
    if (req.compensation_type === 'percent' && req.compensation_percent == null) {
      throw new Error('Every lineup spot must have an amount or a percentage.')
    }
  }

  const percentTotal = reqs.reduce((sum, r) => sum + percentCommitted(r), 0)
  const percentLimit = await artistSharePercent(showId)
  if (percentTotal > percentLimit) {
    throw new Error(`Percentage allocation exceeds ${percentLimit}% of ticket sales (${percentTotal}%).`)
  }

  // Køen lagres før bookingen starter, så den første bølgen følger den.
  if (queues) await saveLineupQueues(showId, show.club_id ?? null, queues)
  await saveLineupQueueChoices(showId, show.club_id ?? null, lineupChoicesFromForm(formData.get('choices')))

  // Tilbudene venter ti minutter. Rydder bookeren i lineupen rett etter
  // Start booking, har ingen komiker fått noe ennå. Bookeren får ikke vite
  // om ventetiden (Tom, ClickUp «Auto-booking»). Se /api/cron/booking-release.
  await holdOffers(showId)

  const { data: started } = await db
    .from('shows')
    .update({ status: 'booking' })
    .eq('id', showId)
    .eq('status', 'draft')
    .select('id')

  // Dag 1 i bølgen. Uten dette rører motoren ingen av plassene — se
  // `startAutoBooking` i lib/actions/booking.ts.
  //
  // Gikk showet faktisk ut av utkast nå, nullstilles klokken på alle
  // plassene: Start booking *er* dag 1. Var showet allerede i gang (to
  // klikk), fylles bare plasser som mangler stempel, så pågående bølger
  // ikke settes tilbake til start.
  // Fra kortet for resten av plassene (et show i booking etter et tilbud
  // sendt for hånd) startes bare plassene kortet gjaldt. Plassen med det
  // manuelle tilbudet skal ikke få et stempel: trekkes tilbudet senere, ville
  // den stått på dag 6 og sendt hele kvoten på én gang.
  const onlySpots = spotIdsFromForm(formData.get('spot_ids'))
  if (onlySpots && (started ?? []).length === 0) {
    // Kortet kan være utdatert: et tilbud sendt for hånd etter at siden ble
    // lastet, gjør plassen tatt. Serveren sjekker derfor selv hvilke av de
    // valgte plassene som fortsatt står ustartet med ledige seter.
    for (const spotId of await stillUnstartedSpots(db, showId, onlySpots)) {
      await startAutoBooking(showId, spotId)
    }
  } else {
    await startAutoBooking(showId, undefined, { restart: (started ?? []).length > 0 })
  }

  // Den første bølgen går ut når ventetiden er over. Dialogen viser selv
  // hvor mange som får tilbud — det er det samme tallet motoren sender.
  scheduleShowAutomation(showId, 'manual-start')
  revalidatePath(`/admin-app/shows/${showId}`)

  return { ok: true as const }
}

/** «Lock spot»: auto-bookeren sender ikke tilbud på plassen. Se migrasjon 108. */
export async function setRequirementLockedAction(formData: FormData) {
  const showId = String(formData.get('show_id') ?? '')
  const reqId = String(formData.get('req_id') ?? '')
  const locked = formData.get('locked') === 'true'
  await assertRequirementAccess(showId, reqId)

  await setRequirementLocked(createAdminClient(), showId, reqId, locked)
  if (!locked) scheduleShowAutomation(showId, `unlock-${reqId}`)
  revalidatePath(`/admin-app/shows/${showId}`)
}

export async function updateShowDetailsAction(formData: FormData) {
  const showId = formData.get('show_id') as string
  const show = await assertShowAccess(showId)
  const db = createAdminClient()
  const date = String(formData.get('date') ?? '').trim()

  // The currency is not picked per show — it is registered on the club under
  // My club, and the show follows it.
  const [{ data: club }, { data: current, error: currentError }] = await Promise.all([
    show.club_id
      ? db.from('clubs').select('currency').eq('id', show.club_id).maybeSingle()
      : Promise.resolve({ data: null }),
    db
      .from('shows')
      .select('title, date, currency, status, deleted_at, ticket_sales_closed_at, start_time, venue_name, venue_address, lineup_change_notice')
      .eq('id', showId)
      .maybeSingle(),
  ])

  if (currentError) throw new Error(currentError.message)
  if (!current) return { error: 'This show no longer exists.' }

  // Without a club currency we leave the show's own — it must not fall back to NOK.
  const clubCurrency = club?.currency ? normalizeCurrency(club.currency) : null

  // Salget leses bare når dato eller valuta faktisk endres. Skjemaet lagrer
  // automatisk for hvert felt, og en tittelendring skal ikke koste to
  // databasekall ekstra.
  const needsSales = date !== current.date.slice(0, 10) || (clubCurrency !== null && clubCurrency !== current.currency)
  const [summary, earliestSaleAt] = needsSales
    ? await Promise.all([getShowSalesSummary(showId), earliestOutstandingSaleAt(showId)])
    : [null, null]

  const check = checkShowDetailsChange({
    show: current,
    date,
    clubCurrency,
    hasSales: summary ? hasOutstandingSales(summary) : false,
    earliestSaleAt,
  })
  if (!check.ok) return { error: check.error }

  // Stedet avgjøres mot klubbens egne lokasjoner — se `resolveShowVenue`.
  // `venue_name` ble før satt til null her ved hver lagring, og det var
  // grunnen til at komikeren leste «Venue: Coming» på et show med full adresse.
  const venue = await resolveShowVenue(db, show.club_id ?? null, venueSelectionFromForm(formData))

  const title = String(formData.get('title') ?? '').trim()
  const startTime = optionalText(formData.get('start_time'))
  const { error } = await db.from('shows').update({
    title,
    // Stripe-produktet bærer tittelen kjøperen ser på betalingssiden. Et nytt
    // navn gir et nytt produkt ved neste checkout; prisen settes uansett per
    // kjøp og påvirkes ikke.
    ...(title !== current.title ? { stripe_product_id: null } : {}),
    slug: String(formData.get('slug') ?? '').trim(),
    description: optionalText(formData.get('description')),
    // Bare når skjemaet sendte feltet, så en annen kaller ikke tømmer typene.
    ...(formData.has('gig_types') ? { gig_types: normalizeGigTypes(formData.get('gig_types')) } : {}),
    date,
    start_time: startTime,
    end_time: optionalText(formData.get('end_time')),
    ...venue,
    capacity: optionalInteger(formData.get('capacity')),
    // Prisen står på billettypene (`ticket-type-actions.ts`); `ticket_price`
    // er avledet av dem.
    currency: check.currency,
  }).eq('id', showId)

  // Next redacts the message on a thrown error in production, and a taken slug
  // is the one failure the booker can actually fix, so it comes back as a value.
  if (error?.code === '23505') return { error: 'That slug is already used by another show.' }
  if (error) throw new Error(error.message)

  // Dato, tid eller sted flyttet etter at noen sa ja: Communication-fanen
  // får et tall og en ferdig melding. Ingenting sendes av seg selv.
  await noteLineupChange(db, showId, current, {
    date,
    start_time: startTime,
    venue_name: venue.venue_name ?? null,
    venue_address: venue.venue_address ?? null,
  })

  // Produktene per billettype bærer også tittelen («Show · Type»).
  if (title !== current.title) {
    const { error: productError } = await db.from('show_ticket_types').update({ stripe_product_id: null }).eq('show_id', showId)
    if (productError) console.warn(`[Shows] Could not reset Stripe products for show ${showId}: ${productError.message}`)
  }

  // Et kjøp som ble startet mens salget var åpent, kan fortsatt betales i en
  // halvtime. Er salgsvinduet for den nye datoen ikke åpnet, ville den
  // betalingen blitt et salg mer enn 90 dager før showet. Databasen sjekker
  // ikke vinduet, så sesjonene avbrytes — etter svaret, så lagringen ikke
  // venter på Stripe.
  if (
    check.dateChanged &&
    ticketSalesState(current).kind === 'open' &&
    ticketSalesState({ ...current, date }).kind === 'not_yet_open'
  ) {
    runAfterResponse(`Expire checkout sessions after moving show ${showId}`, async () => {
      const { failed } = await expireOpenCheckoutSessions(showId)
      if (failed > 0) {
        console.error(`[Shows] Show ${showId} was moved, but ${failed} open checkout sessions could not be expired`)
      }
    })
  }

  revalidatePath(`/admin-app/shows/${showId}`)

  // Skjemaet lagrer automatisk og må vite hva som faktisk ble stående:
  // lenken kan ha falt bort, eller et nytt sted kan ha fått en id.
  return { venue }
}

export async function updateRequirementAction(formData: FormData): Promise<RequirementActionResult> {
  const showId = formData.get('show_id') as string
  const reqId = formData.get('req_id') as string
  await assertRequirementAccess(showId, reqId)
  const db = createAdminClient()

  return runRequirementAction(async () => {
    const input = await getRequirementWriteInput(formData, showId)

    await ensurePercentAllocationWithinLimit(showId, input, reqId)

    const { error } = await db.from('show_requirements').update(input).eq('id', reqId)

    if (error) throw new Error(error.message)

    // Ingen bølge herfra. Denne handlingen hører til veiviseren, som bare
    // vises på utkast, og et utkast har ikke startet. Stemplet vi `auto_started_at`
    // her, ville Start booking arvet en dato fra da plassen sist ble endret —
    // og et utkast som hadde ligget i ti dager sendte hele taket med tilbud på
    // dag én. Bølgen settes i gang av Start booking.
    revalidatePath(`/admin-app/shows/${showId}`)
  })
}

/**
 * Varigheten på én plass, satt fra lineupen etter at bookingen har startet.
 *
 * Bare minuttene skrives. Ingen bølge: hvor lenge komikeren skal stå på
 * scenen, endrer ikke hvem som passer plassen. Tilbud som alt er ute, viser
 * den nye varigheten neste gang komikeren åpner dem.
 */
export async function updateSpotDurationAction(formData: FormData): Promise<RequirementActionResult> {
  const showId = formData.get('show_id') as string
  const reqId = formData.get('req_id') as string
  await assertRequirementAccess(showId, reqId)

  return runRequirementAction(async () => {
    const { error } = await createAdminClient()
      .from('show_requirements')
      .update({ duration_minutes: requirementDurationFromForm(formData.get('duration_minutes')) })
      .eq('id', reqId)
      .eq('show_id', showId)
    if (error) throw new Error(error.message)
    revalidatePath(`/admin-app/shows/${showId}`)
  })
}

/**
 * The role for a single lineup spot, set straight from the booking card.
 *
 * Only the role is written — score, energy, gender and fee keep whatever the
 * booker set on the requirement.
 */
export async function updateSpotRoleAction(formData: FormData) {
  const showId = String(formData.get('show_id') ?? '')
  const reqId = String(formData.get('req_id') ?? '')
  await assertRequirementAccess(showId, reqId)

  const roleName = canonicalRoleLabel(String(formData.get('role_name') ?? '').trim())
  if (!roleName) throw new Error('Pick a role for this spot.')

  const db = createAdminClient()
  const { error } = await db
    .from('show_requirements')
    .update({ role_name: roleName })
    .eq('id', reqId)
    .eq('show_id', showId)

  if (error) throw new Error(error.message)

  // Another role matches other comedians, so an open spot is offered again.
  scheduleShowAutomation(showId, `spot-role-${reqId}`)
  revalidatePath(`/admin-app/shows/${showId}`)
}

/**
 * The fee for a single lineup spot, set straight from the booking card.
 *
 * The fee lives on the requirement, but the artist reads it off their own spot
 * or offer — so those follow along, the same way they are set when a spot is
 * created or an offer is moved. A paid-out spot is left alone.
 */
export async function updateSpotFeeAction(formData: FormData): Promise<RequirementActionResult> {
  const showId = String(formData.get('show_id') ?? '')
  const reqId = String(formData.get('req_id') ?? '')
  await assertRequirementAccess(showId, reqId)

  return runRequirementAction(() => writeSpotFee(formData, showId, reqId))
}

async function writeSpotFee(formData: FormData, showId: string, reqId: string) {
  const compensationType = optionalCompensationType(formData.get('compensation_type'))
  const compensationAmount = compensationType === 'fixed'
    ? optionalMoneyToMinor(formData.get('compensation_amount'))
    : null
  const compensationPercent = compensationType === 'percent'
    ? optionalDecimal(formData.get('compensation_percent'))
    : null

  assertValidCompensation(compensationPercent, compensationAmount)

  await ensurePercentAllocationWithinLimit(showId, { compensation_percent: compensationPercent }, reqId)

  const db = createAdminClient()
  const { error } = await db
    .from('show_requirements')
    .update({
      compensation_type: compensationType,
      compensation_amount: compensationAmount,
      compensation_percent: compensationPercent,
    })
    .eq('id', reqId)
    .eq('show_id', showId)

  if (error) throw new Error(error.message)

  const feeAmount = compensationType === 'fixed' ? compensationAmount : null
  const [spotResult, offerResult] = await Promise.all([
    db
      .from('confirmed_spots')
      .update({ fee_amount: feeAmount })
      .eq('show_id', showId)
      .eq('show_requirement_id', reqId)
      .in('status', ['confirmed', 'completed']),
    db
      .from('booking_offers')
      .update({ fee_amount: feeAmount })
      .eq('show_id', showId)
      .eq('show_requirement_id', reqId)
      .eq('status', 'sent'),
  ])

  const syncError = spotResult.error ?? offerResult.error
  if (syncError) throw new Error(syncError.message)

  revalidatePath(`/admin-app/shows/${showId}`)
}

export async function openRequirementEnergyLevelsAction(formData: FormData) {
  const showId = formData.get('show_id') as string
  const reqId = formData.get('req_id') as string
  const db = createAdminClient()

  if (!showId || !reqId) throw new Error('Show or spot is missing.')
  await assertRequirementAccess(showId, reqId)

  const { error } = await db
    .from('show_requirements')
    .update({ energy_level: 'any' })
    .eq('id', reqId)
    .eq('show_id', showId)

  if (error) throw new Error(error.message)

  scheduleShowAutomation(showId, `open-energy-${reqId}`)
  revalidatePath(`/admin-app/shows/${showId}`)
}

/**
 * Tar bort kravet til skill level på en plass som ikke finner noen.
 *
 * Samme grep som energien over: varselet sier hvor mange som kommer inn, og
 * bookeren åpner plassen med ett trykk i stedet for å vente på at noen blir
 * vurdert opp. Motoren kjøres med en gang, så tilbudene går ut nå.
 */
export async function openRequirementSkillLevelAction(formData: FormData) {
  const showId = formData.get('show_id') as string
  const reqId = formData.get('req_id') as string
  const db = createAdminClient()

  if (!showId || !reqId) throw new Error('Show or spot is missing.')
  await assertRequirementAccess(showId, reqId)

  const { error } = await db
    .from('show_requirements')
    .update({ min_skill: null })
    .eq('id', reqId)
    .eq('show_id', showId)

  if (error) throw new Error(error.message)

  scheduleShowAutomation(showId, `open-skill-${reqId}`)
  revalidatePath(`/admin-app/shows/${showId}`)
}

export async function reorderRequirementsAction(formData: FormData) {
  const showId = String(formData.get('show_id') ?? '')
  const orderedIds = JSON.parse(String(formData.get('ordered_ids') ?? '[]')) as string[]

  if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
    throw new Error('Lineup order is missing.')
  }

  await assertShowAccess(showId)

  const db = createAdminClient()
  const results = await Promise.all(
    orderedIds.map((id, index) =>
      db
        .from('show_requirements')
        .update({ lineup_position: index + 1 })
        .eq('show_id', showId)
        .eq('id', id)
    )
  )

  const firstError = results.find((result) => result.error)?.error
  if (firstError) throw new Error(firstError.message)

  revalidatePath(`/admin-app/shows/${showId}`)
}

/**
 * Sier fra til komikerne en lineup-endring gikk ut over — etter svaret, så
 * bookeren ikke venter på Resend. Den som mistet plassen får én beskjed, ikke
 * to, selv om hen også hadde et tilbud ute.
 */
function notifyLineupChange(showId: string, change: { removed: string[]; withdrawn: string[] }) {
  const removed = [...new Set(change.removed)]
  const withdrawn = [...new Set(change.withdrawn)].filter((artistId) => !removed.includes(artistId))
  if (removed.length === 0 && withdrawn.length === 0) return

  runAfterResponse(`lineup-notices-${showId}`, async () => {
    await notifyRemovedFromLineup(showId, removed)
    await notifyOfferWithdrawn(showId, withdrawn)
  })
}

export async function deleteRequirementAction(formData: FormData) {
  const showId = formData.get('show_id') as string
  const reqId = formData.get('req_id') as string
  await assertRequirementAccess(showId, reqId)
  const db = createAdminClient()
  // Leses før slettingen: kravet tar spots og tilbud med seg i kaskaden.
  const occupants = await requirementOccupants(db, showId, reqId)
  const { error } = await db.from('show_requirements').delete().eq('id', reqId)
  if (error) throw new Error(error.message)
  await normalizeRequirementPositions(showId)
  notifyLineupChange(showId, occupants)
  scheduleFullbookedAutomation(showId, 'delete-requirement')
  revalidatePath(`/admin-app/shows/${showId}`)
}

/**
 * Sletter én plass i lineupen — raden, ikke hele kravet.
 *
 * Et krav med `quantity: 3` er tre rader i kortet. Å slette kravet ville tatt
 * alle tre, så flere enn én plass igjen betyr at antallet telles ned. Er dette
 * den siste plassen, forsvinner kravet.
 *
 * Står det noen på plassen, avlyses bookingen først: den bekreftede spoten
 * settes til `cancelled`, et tilbud som er ute trekkes. Til forskjell fra
 * `removeSpotAndReopenAction` står ikke plassen igjen og venter på å bli
 * fylt — den skal bort.
 */
export async function deleteSpotAction(formData: FormData) {
  const showId = formData.get('show_id') as string
  const reqId = formData.get('req_id') as string
  const spotId = (formData.get('spot_id') as string) || null
  const offerId = (formData.get('offer_id') as string) || null

  await assertRequirementAccess(showId, reqId)
  const db = createAdminClient()
  const removed: string[] = []
  const withdrawn: string[] = []

  if (spotId) {
    await assertSpotAccess(showId, spotId)
    const { data: cancelledSpots } = await db
      .from('confirmed_spots')
      .update({ status: 'cancelled', cancelled_at: new Date().toISOString() })
      .eq('id', spotId)
      .eq('show_id', showId)
      .eq('status', 'confirmed')
      .select('artist_id')
    removed.push(...(cancelledSpots ?? []).map((spot) => spot.artist_id))

    // En spot som alt er spilt eller betalt står utenfor filteret over, men
    // skal fortsatt ut av lineupen slik den ble før.
    await db
      .from('confirmed_spots')
      .update({ status: 'cancelled', cancelled_at: new Date().toISOString() })
      .eq('id', spotId)
      .eq('show_id', showId)
      .neq('status', 'cancelled')
  }

  if (offerId) {
    await assertOfferAccess(showId, offerId)
    const { data: openOffer } = await db
      .from('booking_offers')
      .select('artist_id, status')
      .eq('id', offerId)
      .eq('show_id', showId)
      .maybeSingle()
    if (openOffer?.status === 'sent') withdrawn.push(openOffer.artist_id)

    await db
      .from('booking_offers')
      .update({ status: 'cancelled', responded_at: new Date().toISOString() })
      .eq('id', offerId)
      .eq('show_id', showId)
  }

  notifyLineupChange(showId, { removed, withdrawn })

  const { data: requirement, error: requirementError } = await db
    .from('show_requirements')
    .select('quantity')
    .eq('id', reqId)
    .eq('show_id', showId)
    .single()

  if (requirementError) throw new Error(requirementError.message)

  if ((requirement?.quantity ?? 1) > 1) {
    const { error } = await db
      .from('show_requirements')
      .update({ quantity: requirement.quantity - 1 })
      .eq('id', reqId)
      .eq('show_id', showId)

    if (error) throw new Error(error.message)
  } else {
    const { error } = await db.from('show_requirements').delete().eq('id', reqId)
    if (error) throw new Error(error.message)
    await normalizeRequirementPositions(showId)
  }

  scheduleFullbookedAutomation(showId, 'delete-spot')
  revalidatePath(`/admin-app/shows/${showId}`)
}

export async function updateOfferStatusAction(formData: FormData) {
  const offerId = formData.get('offer_id') as string
  const showId = formData.get('show_id') as string
  const status = formData.get('status') as BookingOfferStatus
  await assertOfferAccess(showId, offerId)
  const db = createAdminClient()

  const { data: before } = await db
    .from('booking_offers')
    .select('artist_id, show_requirement_id, status')
    .eq('id', offerId)
    .eq('show_id', showId)
    .maybeSingle()

  if (status === 'accepted') {
    const accepted = await acceptBookingOfferById(offerId)
    // Bookeren svarte på komikerens vegne. `repaired` betyr at plassen ble
    // laget nå — da har komikeren ikke fått noen bekreftelse.
    if (accepted.repaired && before) {
      const { artist_id: artistId, show_requirement_id: requirementId } = before
      runAfterResponse(`notify-added-${offerId}`, () => notifyAddedToLineup(showId, artistId, requirementId))
    }
    revalidatePath(`/admin-app/shows/${showId}`)
    return
  }

  const { removedArtistIds } = await cancelConfirmedSpotForOffer(offerId)
  // Bookeren tok komikeren ut av en bekreftet plass. Samme regel som «Remove»:
  // motoren tilbyr hen ikke showet igjen. Hen kan fortsatt velges for hånd.
  for (const artistId of removedArtistIds) {
    await excludeArtistFromAutomaticBooking(db, showId, artistId, 'admin_removed_spot')
  }

  const { error } = await db.from('booking_offers').update({
    status,
    responded_at: status === 'sent' ? null : new Date().toISOString(),
  }).eq('id', offerId)

  if (error) throw new Error(error.message)

  // `cancelled` på et tilbud som sto ute er klubben som trekker det. `declined`
  // og `expired` er komikerens eget svar ført inn av bookeren — ingen beskjed.
  notifyLineupChange(showId, {
    removed: removedArtistIds,
    withdrawn: status === 'cancelled' && before?.status === 'sent' ? [before.artist_id] : [],
  })
  if (status !== 'sent') {
    scheduleShowAutomation(showId, `offer-status-${status}`)
  }
  revalidatePath(`/admin-app/shows/${showId}`)
}

export async function cancelOfferAction(formData: FormData) {
  const offerId = formData.get('offer_id') as string
  const showId = formData.get('show_id') as string
  await assertOfferAccess(showId, offerId)
  const db = createAdminClient()

  // Komikeren kan ha rukket å svare siden bookeren åpnet siden.
  const { data: offer, error: offerError } = await db
    .from('booking_offers')
    .update({ status: 'cancelled', responded_at: new Date().toISOString() })
    .eq('id', offerId)
    .eq('show_id', showId)
    .eq('status', 'sent')
    .select('artist_id')
    .maybeSingle()

  if (offerError) throw new Error(offerError.message)
  if (!offer) {
    revalidatePath(`/admin-app/shows/${showId}`)
    return
  }
  await excludeArtistFromAutomaticBooking(db, showId, offer.artist_id, 'admin_cancelled_offer')
  notifyLineupChange(showId, { removed: [], withdrawn: [offer.artist_id] })
  scheduleShowAutomation(showId, 'cancel-offer')
  revalidatePath(`/admin-app/shows/${showId}`)
}

/**
 * Setter et show i booking tilbake til planlegging («Planning», `draft`).
 *
 * Bookeren vil kunne stoppe opp og endre lineupen uten at motoren sender mer.
 * Valgt av prosjektleder (2026-11-17):
 *  - Tilbud som er ute trekkes, og komikerne får beskjed. I planlegging
 *    går det ingen tilbud, heller ikke de som allerede står ute.
 *  - Bookede komikere beholder plassen. De vises i planlegging og kan
 *    administreres via «Manage confirmed comedians».
 *
 * Stempelet `auto_started_at` nullstilles på alle plassene: når bookingen
 * startes igjen, er det dag 1. Uten det ville en plass som sto på dag 6
 * sendt hele kvoten på én gang. De som får tilbudet trukket, holdes ikke
 * utenfor — de kan spørres igjen når bookingen starter på nytt.
 */
export async function moveShowToPlanningAction(formData: FormData): Promise<{ ok: true; withdrawn: number } | { ok: false; error: string }> {
  const showId = String(formData.get('show_id') ?? '')
  await assertShowAccess(showId)
  const db = createAdminClient()

  const { data: moved, error: moveError } = await db
    .from('shows')
    .update({ status: 'draft' })
    .eq('id', showId)
    .in('status', ['booking', 'fullbooked'])
    .select('id')
  if (moveError) return { ok: false, error: moveError.message }
  if (!moved || moved.length === 0) {
    return { ok: false, error: 'Only a show that is booking can go back to planning.' }
  }

  const { data: withdrawn, error: offersError } = await db
    .from('booking_offers')
    .update({ status: 'cancelled', responded_at: new Date().toISOString() })
    .eq('show_id', showId)
    .eq('status', 'sent')
    .select('artist_id')
  if (offersError) return { ok: false, error: offersError.message }

  const { error: reqError } = await db
    .from('show_requirements')
    .update({ auto_started_at: null })
    .eq('show_id', showId)
  if (reqError) return { ok: false, error: reqError.message }

  notifyLineupChange(showId, { removed: [], withdrawn: (withdrawn ?? []).map((offer) => offer.artist_id) })
  revalidatePath(`/admin-app/shows/${showId}`)
  revalidatePath('/admin-app/shows')
  return { ok: true, withdrawn: withdrawn?.length ?? 0 }
}

export async function removeSpotAndReopenAction(formData: FormData) {
  const spotId = formData.get('spot_id') as string
  const showId = formData.get('show_id') as string
  // Bookeren sier om komikeren selv avlyste. Det er en helt annen sak enn at
  // klubben ombestemte seg, og den eneste som skal telle på scoren.
  const artistCancelled = String(formData.get('artist_cancelled') ?? '') === 'true'
  const db = createAdminClient()

  const show = await assertShowAccess(showId)
  await assertSpotAccess(showId, spotId)

  const { data: spot } = await db
    .from('confirmed_spots')
    .select('id, artist_id, show_requirement_id, status')
    .eq('id', spotId)
    .eq('show_id', showId)
    .single()

  if (!spot) throw new Error('Spot not found.')

  if (artistCancelled) {
    await savePerformanceReview(db, {
      confirmedSpotId: spot.id,
      artistId: spot.artist_id,
      showId,
      clubId: show?.club_id ?? null,
      rating: 'no_show',
      notes: 'Cancelled the spot.',
      reviewedBy: await currentProfileId(),
    })
  }

  // Cancel active offers for this requirement so the slot re-opens cleanly
  await db
    .from('booking_offers')
    .update({ status: 'cancelled' })
    .eq('show_id', showId)
    .eq('show_requirement_id', spot.show_requirement_id)
    .eq('status', 'sent')

  // Cancel the spot
  await db
    .from('confirmed_spots')
    .update({ status: 'cancelled', cancelled_at: new Date().toISOString() })
    .eq('id', spotId)

  // Tilbudet som ga plassen står fortsatt som `accepted`. Blir det stående,
  // teller artisten som opptatt på showet og forsvinner ut av den manuelle
  // lista. Eksklusjonsraden under holder automatikken unna — dette handler
  // bare om hva admin selv kan plukke fra igjen.
  await db
    .from('booking_offers')
    .update({ status: 'cancelled', responded_at: new Date().toISOString() })
    .eq('show_id', showId)
    .eq('artist_id', spot.artist_id)
    .in('status', ['sent', 'accepted'])

  await excludeArtistFromAutomaticBooking(db, showId, spot.artist_id, 'admin_removed_spot')

  // Avlyste komikeren selv, vet hen det allerede. Ellers er det klubben som
  // har tatt hen ut, og da skal hen ha beskjed.
  if (!artistCancelled && spot.status === 'confirmed') {
    notifyLineupChange(showId, { removed: [spot.artist_id], withdrawn: [] })
  }

  // Ingen ny runde av seg selv. Bookeren velger etterpå: plukke selv, eller
  // «Auto-book new» (`resumeAutoBookingAction`). Til da står plassen — også
  // når den daglige kjøringen går over showet. Se migrasjon 094.
  const { error: pauseError } = await db
    .from('show_requirements')
    .update({ rebook_paused_at: new Date().toISOString() })
    .eq('id', spot.show_requirement_id)
    .eq('show_id', showId)
  if (pauseError) throw new Error(pauseError.message)

  // Er plassen åpen for søknader, fyller ikke motoren den — da er det
  // ventelisten klubben skal ta av, og den skal klubben få høre om.
  runAfterResponse(`waitlist-${spot.show_requirement_id}`, () => notifyClubWaitlist(spot.show_requirement_id))

  revalidatePath(`/admin-app/shows/${showId}`)
  revalidatePath('/admin-app/bookings')
  return { requirementId: spot.show_requirement_id as string }
}

/**
 * «Auto-book new» etter en fjerning: motoren tar plassen igjen.
 *
 * Bølgen starter forfra — også andre gangen skal de beste få sjansen først.
 * Motoren ser at plassen har hatt en komiker som falt fra, og bruker «Ledig
 * spot»-e-posten i stedet for det vanlige tilbudet. Komikeren som ble tatt
 * ut, står fortsatt i `show_artist_booking_exclusions` og spørres ikke.
 */
export async function resumeAutoBookingAction(formData: FormData) {
  const showId = formData.get('show_id') as string
  const reqId = formData.get('req_id') as string
  await assertRequirementAccess(showId, reqId)

  // `startAutoBooking` med omstart nuller pausen. Den står over plasser åpne
  // for søknader og show som ikke er i gang — da må pausen nulles her, ellers
  // står plassen fast når søknadene lukkes.
  const { error } = await createAdminClient()
    .from('show_requirements')
    .update({ rebook_paused_at: null })
    .eq('id', reqId)
    .eq('show_id', showId)
  if (error) throw new Error(error.message)

  await startAutoBooking(showId, reqId, { restart: true })
  scheduleShowAutomation(showId, `resume-${reqId}`)
  revalidatePath(`/admin-app/shows/${showId}`)
}

export async function moveSpotAction(formData: FormData) {
  const spotId = formData.get('spot_id') as string
  const newReqId = formData.get('show_requirement_id') as string
  const showId = formData.get('show_id') as string
  await assertSpotAccess(showId, spotId)
  await assertRequirementAccess(showId, newReqId)
  const db = createAdminClient()

  const [{ data: req }, { count: filled }] = await Promise.all([
    db.from('show_requirements').select('quantity').eq('id', newReqId).single(),
    db.from('confirmed_spots')
      .select('*', { count: 'exact', head: true })
      .eq('show_requirement_id', newReqId)
      .in('status', ['confirmed', 'completed', 'paid']),
  ])

  if (req && (filled ?? 0) >= req.quantity) {
    throw new Error('This role is already filled.')
  }

  const { error } = await db
    .from('confirmed_spots')
    .update({ show_requirement_id: newReqId })
    .eq('id', spotId)
    .eq('show_id', showId)

  if (error) throw new Error(error.message)
  revalidatePath(`/admin-app/shows/${showId}`)
}

export async function movePendingOfferAction(formData: FormData) {
  const offerId = formData.get('offer_id') as string
  const newReqId = formData.get('show_requirement_id') as string
  const showId = formData.get('show_id') as string
  const db = createAdminClient()

  if (!offerId || !newReqId || !showId) throw new Error('Offer, spot or show is missing.')
  await assertOfferAccess(showId, offerId)
  await assertRequirementAccess(showId, newReqId)

  const [{ data: offer }, { data: requirement }, { count: filled }] = await Promise.all([
    db
      .from('booking_offers')
      .select('id, show_id, show_requirement_id, status')
      .eq('id', offerId)
      .eq('show_id', showId)
      .single(),
    db
      .from('show_requirements')
      .select('id, show_id, quantity, compensation_type, compensation_amount')
      .eq('id', newReqId)
      .eq('show_id', showId)
      .single(),
    db.from('confirmed_spots')
      .select('*', { count: 'exact', head: true })
      .eq('show_requirement_id', newReqId)
      .in('status', ['confirmed', 'completed', 'paid']),
  ])

  if (!offer) throw new Error('That offer does not exist on this show.')
  if (!requirement) throw new Error('That spot does not exist on this show.')
  if (offer.status !== 'sent') throw new Error('Only offers awaiting a reply can be moved.')
  if (offer.show_requirement_id === newReqId) return
  if ((filled ?? 0) >= requirement.quantity) throw new Error('This spot is already filled.')

  const { error } = await db
    .from('booking_offers')
    .update({
      show_requirement_id: newReqId,
      fee_amount: requirement.compensation_type === 'fixed' ? requirement.compensation_amount : null,
      // Bookeren har plassert komikeren selv. Passer hen ikke kravene på den
      // nye plassen, skal motoren ikke trekke tilbudet — se lib/booking-rules.ts.
      source: 'manual',
    })
    .eq('id', offerId)
    .eq('show_id', showId)
    .eq('status', 'sent')

  if (error) throw new Error(error.message)
  revalidatePath(`/admin-app/shows/${showId}`)
}

export async function swapArtistAction(formData: FormData) {
  const spotId = formData.get('spot_id') as string
  const newArtistId = formData.get('new_artist_id') as string
  const showId = formData.get('show_id') as string
  await assertSpotAccess(showId, spotId)
  const db = createAdminClient()
  await assertArtistBookableForShow(db, showId, newArtistId)

  const { data: oldSpot } = await db
    .from('confirmed_spots')
    .select('show_requirement_id, fee_amount, currency, artist_id, status')
    .eq('id', spotId)
    .single()

  if (!oldSpot) throw new Error('Spot not found.')

  const { data: existingSpot } = await db
    .from('confirmed_spots')
    .select('id')
    .eq('show_id', showId)
    .eq('artist_id', newArtistId)
    .in('status', ['confirmed', 'completed', 'paid'])
    .maybeSingle()

  if (existingSpot) throw new Error('This artist is already in the lineup.')

  await db
    .from('confirmed_spots')
    .update({ status: 'cancelled', cancelled_at: new Date().toISOString() })
    .eq('id', spotId)
    .eq('show_id', showId)

  const { error } = await db
    .from('confirmed_spots')
    .insert({
      show_id: showId,
      artist_id: newArtistId,
      show_requirement_id: oldSpot.show_requirement_id,
      fee_amount: oldSpot.fee_amount,
      currency: oldSpot.currency ?? 'NOK',
      status: 'confirmed',
      confirmed_at: new Date().toISOString(),
    })

  if (error) throw new Error(error.message)

  await clearArtistBookingExclusion(db, showId, newArtistId)
  // Den som ble byttet ut, er tatt av showet på samme måte som med «Remove»:
  // motoren skal ikke tilby hen en annen plass på det samme showet.
  if (oldSpot.artist_id !== newArtistId) {
    await excludeArtistFromAutomaticBooking(db, showId, oldSpot.artist_id, 'admin_swapped_out')
  }

  // Et bytte er to beskjeder: én ut, én inn. Ingen av dem har svart på noe.
  if (oldSpot.status === 'confirmed') notifyLineupChange(showId, { removed: [oldSpot.artist_id], withdrawn: [] })
  runAfterResponse(`notify-added-${spotId}`, () => notifyAddedToLineup(showId, newArtistId, oldSpot.show_requirement_id))

  revalidatePath(`/admin-app/shows/${showId}`)
}

export async function addArtistToRequirementAction(formData: FormData) {
  const showId = formData.get('show_id') as string
  const artistId = formData.get('artist_id') as string
  const requirementId = formData.get('show_requirement_id') as string
  const currency = (formData.get('currency') as string | null) ?? 'NOK'
  const requirement = await assertRequirementAccess(showId, requirementId)
  const db = createAdminClient()
  await assertArtistBookableForShow(db, showId, artistId)

  const { data: existingSpot } = await db
    .from('confirmed_spots')
    .select('id')
    .eq('show_id', showId)
    .eq('artist_id', artistId)
    .in('status', ['confirmed', 'completed', 'paid'])
    .maybeSingle()

  if (existingSpot) throw new Error('This artist is already in the lineup.')

  const { count: filled } = await db.from('confirmed_spots')
    .select('*', { count: 'exact', head: true })
    .eq('show_requirement_id', requirementId)
    .in('status', ['confirmed', 'completed', 'paid'])

  if (requirement && (filled ?? 0) >= requirement.quantity) {
    throw new Error('This role is already filled.')
  }

  const feeAmount = requirement?.compensation_type === 'fixed' ? requirement.compensation_amount : null

  const { data: added, error } = await db.from('confirmed_spots').insert({
    show_id: showId,
    artist_id: artistId,
    show_requirement_id: requirementId,
    fee_amount: feeAmount,
    currency,
    status: 'confirmed',
    confirmed_at: new Date().toISOString(),
  }).select('id').single()

  if (error) throw new Error(error.message)
  // Tellingen over og innsettingen her er to omganger — se lib/booking-seats.ts.
  await rollBackIfSeatWasTaken(db, { requirementId, spotId: added.id })

  // Mark pending offers for this requirement as filled
  await db
    .from('booking_offers')
    .update({ status: 'filled_by_other' })
    .eq('show_id', showId)
    .eq('show_requirement_id', requirementId)
    .eq('status', 'sent')

  await clearArtistBookingExclusion(db, showId, artistId)
  runAfterResponse(`notify-added-${added.id}`, () => notifyAddedToLineup(showId, artistId, requirementId))

  await db.from('shows').update({ status: 'booking' }).eq('id', showId).in('status', ['draft'])
  scheduleFullbookedAutomation(showId, 'add-artist-spot')
  revalidatePath(`/admin-app/shows/${showId}`)
}

export async function sendOfferToArtistAction(formData: FormData) {
  const showId = formData.get('show_id') as string
  const artistId = formData.get('artist_id') as string
  const requirementId = formData.get('show_requirement_id') as string
  await assertRequirementAccess(showId, requirementId)

  if (!artistId) throw new Error('Pick a comedian to send the offer to.')

  // `sendManualBookingOffer` sjekker det samme, men da er tilbudet halvveis
  // laget. Her stopper vi før noe skrives.
  await assertArtistBookableForShow(createAdminClient(), showId, artistId)
  await clearArtistBookingExclusion(createAdminClient(), showId, artistId)
  await sendManualBookingOffer(showId, artistId, requirementId)
  revalidatePath(`/admin-app/shows/${showId}`)
  revalidatePath('/admin-app/bookings')
}

export async function addManualSpotAction(_prevState: ManualSpotActionState, formData: FormData): Promise<ManualSpotActionState> {
  const showId = formData.get('show_id') as string
  const artistId = formData.get('artist_id') as string
  const requirementId = formData.get('show_requirement_id') as string
  const feeAmount = optionalMoneyToMinor(formData.get('fee_amount'))
  const currency = optionalText(formData.get('currency')) ?? 'NOK'
  const db = createAdminClient()

  if (!showId || !artistId || !requirementId) {
    return manualSpotState('error', 'Pick an artist and a role before adding to the lineup.')
  }

  const requirement = await assertRequirementAccess(showId, requirementId)
  await assertArtistBookableForShow(db, showId, artistId)

  const { data: existingSpot } = await db
    .from('confirmed_spots')
    .select('id')
    .eq('show_id', showId)
    .eq('artist_id', artistId)
    .in('status', ['confirmed', 'completed', 'paid'])
    .maybeSingle()

  if (existingSpot) return manualSpotState('error', 'This artist is already in the lineup.')

  const { count: filled } = await db.from('confirmed_spots')
    .select('*', { count: 'exact', head: true })
    .eq('show_requirement_id', requirementId)
    .in('status', ['confirmed', 'completed', 'paid'])

  if (requirement && (filled ?? 0) >= requirement.quantity) {
    return manualSpotState('error', 'This role is already filled. Add more spots or remove an artist first.')
  }

  const { data: added, error } = await db.from('confirmed_spots').insert({
    show_id: showId,
    artist_id: artistId,
    show_requirement_id: requirementId,
    fee_amount: feeAmount,
    currency,
    status: 'confirmed',
    confirmed_at: new Date().toISOString(),
  }).select('id').single()

  if (error) return manualSpotState('error', error.message)

  // Tellingen over og innsettingen her er to omganger — se lib/booking-seats.ts.
  try {
    await rollBackIfSeatWasTaken(db, { requirementId, spotId: added.id })
  } catch (raceError) {
    return manualSpotState('error', (raceError as Error).message)
  }

  await clearArtistBookingExclusion(db, showId, artistId)
  runAfterResponse(`notify-added-${added.id}`, () => notifyAddedToLineup(showId, artistId, requirementId))

  await db.from('shows').update({ status: 'booking' }).eq('id', showId).in('status', ['draft'])
  scheduleFullbookedAutomation(showId, 'manual-spot')
  revalidatePath(`/admin-app/shows/${showId}`)
  return manualSpotState('success', 'The artist was added to the lineup.')
}

/**
 * Vurderer én komiker etter showet.
 *
 * Ett trykk per komiker, og scoren endrer seg med en gang. Det er denne
 * sløyfen som gjør køen bedre over tid: uten vurderinger står alle likt, og
 * motoren har ingenting å prioritere etter.
 *
 * Vurderingen kan endres i 30 dager. Etter det er kvelden for langt unna til
 * at noen husker den godt nok.
 */
export async function saveLineupReviewAction(formData: FormData) {
  const showId = String(formData.get('show_id') ?? '')
  const spotId = String(formData.get('spot_id') ?? '')
  const rating = String(formData.get('rating') ?? '') as PerformanceRating
  const notes = optionalText(formData.get('notes'))

  if (!PERFORMANCE_RATINGS.includes(rating)) throw new Error('Pick how the evening went.')

  const show = await assertShowAccess(showId)
  await assertSpotAccess(showId, spotId)
  const db = createAdminClient()

  const { data: showRow } = await db.from('shows').select('date').eq('id', showId).maybeSingle()
  if (!showRow || !canReviewShow(showRow.date)) {
    throw new Error('This show can no longer be reviewed.')
  }

  const { data: spot } = await db
    .from('confirmed_spots')
    .select('id, artist_id')
    .eq('id', spotId)
    .eq('show_id', showId)
    .maybeSingle()

  if (!spot) throw new Error('Spot not found.')

  await savePerformanceReview(db, {
    confirmedSpotId: spot.id,
    artistId: spot.artist_id,
    showId,
    clubId: show?.club_id ?? null,
    rating,
    notes,
    reviewedBy: await currentProfileId(),
  })

  revalidatePath(`/admin-app/shows/${showId}`)
  revalidatePath('/admin-app/shows')
}

// ─────────────────────────────────────────────────────────────
// Billettsalg og sletting
//
// Handlingene under returnerer `{ error }` i stedet for å kaste. Next
// skjuler meldingen i en kastet feil i produksjon, og her er meldingen det
// bookeren trenger for å vite hva som må gjøres før hen kan gå videre.
// ─────────────────────────────────────────────────────────────

export type StopTicketSalesResult =
  | { ok: true; expiredCheckoutSessions: number; warning?: string }
  | { error: string }

export type ResumeTicketSalesResult = { ok: true } | { error: string }

export type RefundAllShowTicketsResult =
  | {
      ok: true
      total: number
      refunded: number
      failed: number
      errors: string[]
      /** Ordrer som ikke ble forsøkt før tidsbudsjettet gikk ut. Dialogen kaller igjen. */
      remaining: number
    }
  | { error: string }

/**
 * Hvor lenge én «Refund all» holder på før den gir fra seg svaret. Kort med
 * vilje: siden setter ingen `maxDuration` (en lav verdi ville kuttet andre
 * handlinger på siden, som plakatgenerering), og korte runder holder seg
 * innenfor enhver plattformgrense. Dialogen kaller igjen til alt er refundert.
 */
const REFUND_ALL_TIME_BUDGET_MS = 8_000

function actionErrorMessage(error: unknown) {
  return error instanceof Error && error.message ? error.message : 'Something went wrong. Please try again.'
}

/** Profilen som gjør endringen, til `*_by`-kolonnene. Null tåles — raden sier da bare når. */
async function currentProfileId() {
  const user = await getAuthUser()
  if (!user) return null
  const profile = await getSessionProfile(user.id)
  return profile?.id ?? null
}

/** Sluggen hentes før endringen, så arrangementssiden kan revalideres også når showet er borte. */
async function showSlug(showId: string) {
  const { data } = await createAdminClient().from('shows').select('slug').eq('id', showId).maybeSingle()
  return data?.slug ?? null
}

/** Salgsstatus vises i admin, på ordrelisten og på de offentlige sidene. */
function revalidateShowSales(showId: string, slug: string | null) {
  revalidatePath(`/admin-app/shows/${showId}`)
  revalidatePath('/admin-app/shows')
  revalidatePath('/admin-app/orders')
  revalidatePath('/events')
  if (slug) revalidatePath(`/events/${slug}`)
}

/**
 * Det bookeren må se før sletting: salgsstatus, tall og hva som kommer til å
 * skje. Dialogen henter dette når den åpnes, så tallene er ferske.
 */
export async function getShowSalesOverviewAction(showId: string): Promise<ShowSalesOverviewDto | { error: string }> {
  try {
    await assertShowAccess(showId)
    return toShowSalesOverviewDto(await getShowSalesOverview(showId))
  } catch (error) {
    return { error: actionErrorMessage(error) }
  }
}

/**
 * Sletter et show — eller arkiverer det, når det har salgshistorikk.
 *
 * Avgjørelsen tas av `delete_show()` under lås på showraden, ikke her: et
 * kjøp som fullføres mens bookeren står i dialogen skal stoppe slettingen.
 * Et show med betalinger som ikke er refundert kan aldri slettes.
 *
 * Før slettingen stenges salget og påbegynte kjøp avbrytes — se
 * `stopSalesBeforeDeletion`. Et show som alt er blokkert får ikke den
 * bivirkningen: da svarer vi før noe endres.
 */
export async function deleteShowAction(formData: FormData): Promise<{ error: string } | undefined> {
  const showId = String(formData.get('show_id') ?? '')
  let slug: string | null = null
  let salesStopped = false

  // Stengte vi salget og slettingen likevel stoppet, skal bookeren vite det,
  // og sidene skal vise det.
  const failure = (message: string) => {
    if (!salesStopped) return { error: message }
    revalidateShowSales(showId, slug)
    return { error: `${message} Ticket sales for the show have been stopped.` }
  }

  try {
    await assertShowAccess(showId)
    const [actorId, loadedSlug, summary] = await Promise.all([
      currentProfileId(),
      showSlug(showId),
      getShowSalesSummary(showId),
    ])
    slug = loadedSlug

    if (hasOutstandingSales(summary)) return { error: deleteShowBlockedMessage(summary) }

    // Lineupen leses før slettingen — etterpå er radene borte (se
    // `collectShowCancellationNotice`). Feiler oppslaget, slettes showet
    // likevel: bookeren skal ikke stoppes av en e-post vi ikke fikk forberedt.
    const cancellationNotice = await collectShowCancellationNotice(showId).catch((error) => {
      console.error(`[Shows] Could not read the lineup of ${showId} before deleting it: ${actionErrorMessage(error)}`)
      return null
    })

    salesStopped = (await stopSalesBeforeDeletion(showId, actorId)).salesStopped

    const { data, error } = await createAdminClient()
      .rpc('delete_show', { p_show_id: showId, p_actor_id: actorId })
      .single()

    if (error || !data) {
      console.error(`[Shows] delete_show failed for ${showId}: ${error?.message ?? 'no result'}`)
      return failure(`The show could not be deleted: ${error?.message ?? 'the database returned no result'}.`)
    }

    if (data.result === 'blocked') {
      // `delete_show()` teller ikke disputter i svaret sitt. Tallene hentes på
      // nytt, så meldingen ikke ber bookeren refundere noe Stripe avviser.
      const latest = await getShowSalesSummary(showId).catch(() => null)
      return failure(
        deleteShowBlockedMessage({
          ...data,
          open_dispute_orders: latest?.open_dispute_orders ?? 0,
          pending_refund_orders: latest?.pending_refund_orders ?? 0,
        }),
      )
    }
    if (data.result === 'not_found') return { error: 'This show no longer exists. It may already have been deleted.' }

    // Slettet eller arkivert: uansett er kvelden avlyst for dem som sto der.
    runAfterResponse(`show-cancelled-notices-${showId}`, () => sendShowCancellationNotices(cancellationNotice))

    revalidateShowSales(showId, slug)
  } catch (error) {
    return failure(actionErrorMessage(error))
  }

  return undefined
}

/**
 * Stenger billettsalget uten å avpublisere showet. Arrangementssiden står,
 * solgte billetter gjelder fortsatt, og påbegynte kjøp avbrytes hos Stripe.
 */
export async function stopTicketSalesAction(formData: FormData): Promise<StopTicketSalesResult> {
  const showId = String(formData.get('show_id') ?? '')
  let slug: string | null = null

  try {
    await assertShowAccess(showId)
    const [actorId, loadedSlug] = await Promise.all([currentProfileId(), showSlug(showId)])
    slug = loadedSlug

    const { expiredCheckoutSessions, failedCheckoutSessions } = await stopTicketSales(showId, actorId)
    revalidateShowSales(showId, slug)

    // Et kjøp Stripe ikke lot oss avbryte kan fortsatt betales. Databasen gir
    // ingen billett for det og pengene refunderes, men bookeren skal ikke få
    // høre at alt ble avbrutt når det ikke ble det.
    if (failedCheckoutSessions > 0) {
      const n = failedCheckoutSessions
      return {
        ok: true,
        expiredCheckoutSessions,
        warning:
          `${n} ${n === 1 ? 'purchase' : 'purchases'} in progress couldn't be cancelled at Stripe. ` +
          `If ${n === 1 ? 'that buyer' : 'those buyers'} still ${n === 1 ? 'pays' : 'pay'}, the payment is refunded ` +
          'automatically and no ticket is issued.',
      }
    }

    return { ok: true, expiredCheckoutSessions }
  } catch (error) {
    // Salget er stengt i databasen — bare oppryddingen hos Stripe feilet.
    // Det er en advarsel, ikke en feil, ellers ville bookeren trodd salget
    // fortsatt var åpent.
    if (error instanceof CheckoutSessionExpiryError) {
      revalidateShowSales(showId, slug)
      return { ok: true, expiredCheckoutSessions: error.expiredCheckoutSessions, warning: error.message }
    }

    console.error(`[Shows] Stop ticket sales for ${showId} failed: ${actionErrorMessage(error)}`)
    return { error: actionErrorMessage(error) }
  }
}

export async function resumeTicketSalesAction(formData: FormData): Promise<ResumeTicketSalesResult> {
  const showId = String(formData.get('show_id') ?? '')

  try {
    await assertShowAccess(showId)
    const slug = await showSlug(showId)
    await resumeTicketSales(showId)
    revalidateShowSales(showId, slug)
    return { ok: true }
  } catch (error) {
    return { error: actionErrorMessage(error) }
  }
}

export type PublishShowResult = { ok: true } | { error: string }

/**
 * Klubben publiserer showet selv.
 *
 * Showet publiserte seg selv før, i det lineupen ble full — uten plakat,
 * tekst og billettpris. Nå stopper automatikken på `fullbooked`, klubben får
 * «Line-up is booked – Publish?», og dette er knappen e-posten peker til.
 *
 * Plakat, tekst og pris sperrer ikke: dialogen viser hva som mangler, og
 * valget er klubbens. Full lineup og ferdig utbetalingsoppsett sperrer.
 */
export async function publishShowAction(formData: FormData): Promise<PublishShowResult> {
  const showId = String(formData.get('show_id') ?? '')

  try {
    await assertShowAccess(showId)
    const slug = await showSlug(showId)
    const result = await publishShow(showId)

    if (!result.published) {
      switch (result.reason) {
        case 'no_requirements':
          return { error: 'Add at least one lineup spot before publishing.' }
        case 'requirements_not_filled':
          return { error: 'The lineup is not full. Fill every spot, or delete the spot, before publishing.' }
        case 'club_not_payable':
          return { error: 'The club’s payout setup is not finished. Complete it under Finances before publishing.' }
        case 'show_not_found':
          return { error: 'The show could not be found.' }
        default:
          return { error: result.message ?? 'The show could not be published.' }
      }
    }

    revalidateShowSales(showId, slug)
    revalidatePath('/admin-app/marketing')
    revalidatePath('/admin-app')
    return { ok: true }
  } catch (error) {
    console.error(`[Shows] Publish ${showId} failed: ${actionErrorMessage(error)}`)
    return { error: actionErrorMessage(error) }
  }
}

/**
 * Refunderer alle betalte ordrer på showet — steget før et show med salg
 * kan slettes.
 *
 * Krever at salget er stengt, så ingen ny billett selges mens refusjonene
 * går, og at bookeren har skrevet inn showets tittel. Refusjonen kan ikke
 * angres og går rett på klubbens Stripe-saldo.
 *
 * Refunderer så mange som rekkes innenfor tidsbudsjettet og sier hvor mange
 * som gjenstår. Hver ordre er idempotent mot Stripe, så neste kall tar bare
 * de som ikke er refundert.
 */
export async function refundAllShowTicketsAction(formData: FormData): Promise<RefundAllShowTicketsResult> {
  const showId = String(formData.get('show_id') ?? '')
  const confirmTitle = String(formData.get('confirm_title') ?? '').trim()
  let slug: string | null = null
  let started = false

  try {
    await assertShowAccess(showId)
    const [overview, loadedSlug] = await Promise.all([getShowSalesOverview(showId), showSlug(showId)])
    slug = loadedSlug

    if (!isTicketSalesStopped(overview.sales)) {
      return { error: 'Stop ticket sales before refunding all tickets.' }
    }
    if (!confirmTitle || confirmTitle !== overview.title.trim()) {
      return { error: 'Type the exact show title to confirm the refund.' }
    }
    // Ikke en feil: dialogen kaller igjen så lenge noe gjensto, og en
    // webhook kan ha refundert de siste i mellomtiden.
    if (!hasRefundableSales(overview.summary)) {
      return { ok: true, total: 0, refunded: 0, failed: 0, errors: [], remaining: 0 }
    }

    started = true
    // Én stor refusjon i ett kall ville nådd tidsgrensen på et stort show,
    // og da blir svaret en generell feil uten tall. Med en frist stopper
    // `refundShow` før, og dialogen fortsetter med resten.
    const result = await refundShow(showId, { deadline: Date.now() + REFUND_ALL_TIME_BUDGET_MS })
    return {
      ok: true,
      total: result.total,
      refunded: result.refunded,
      failed: result.failed,
      errors: result.errors,
      remaining: result.remaining,
    }
  } catch (error) {
    const message = actionErrorMessage(error)
    console.error(`[Shows] Refund all tickets for ${showId} failed: ${message}`)

    // Noen ordrer kan være refundert før det smalt. Hver ordre er idempotent
    // mot Stripe, så et nytt forsøk er trygt — men bookeren må vite det.
    return {
      error: started
        ? `${message} Some orders may already be refunded. Check the orders list, then try again.`
        : message,
    }
  } finally {
    if (started) revalidateShowSales(showId, slug)
  }
}

export async function dismissBookingAlert(form: FormData) {
  const showId = String(form.get('show_id') ?? '')
  const key = String(form.get('alert_id') ?? '')
  await assertShowAccess(showId)
  const profileId = await currentProfileId()
  if (!profileId || !key.startsWith(showId + ':') || key.length > 180) throw new Error('Invalid alert.')
  const { error } = await createAdminClient().from('booker_notices').upsert({
    show_id: showId, profile_id: profileId, notice_key: key, dismissed: true,
  }, { onConflict: 'profile_id,notice_key' })
  if (error) throw new Error('Could not dismiss this alert.')
  revalidatePath('/admin-app/shows')
}
