import { notFound } from 'next/navigation'
import Link from 'next/link'
import { createAdminClient } from '@/lib/supabase/admin'
import { formatTicketCode } from '@/lib/tickets'
import { AdminHeader } from '@/components/admin/admin-header'
import { DeleteShowDialog } from '@/components/admin/delete-show-dialog'
import { ShowSalesPanel, TicketSalesChip } from '@/components/admin/show-sales-panel'
import { getShowSalesOverview, toShowSalesOverviewDto, toTicketSalesStateDto } from '@/lib/show-sales'
import { ticketSalesState } from '@/lib/ticket-sales'
import { updateShowDetailsAction } from '../actions'
import { buildBookingSpots } from '@/lib/booking-spots'
import { OverviewTab } from './overview-tab'
import { ShowTabs } from './show-tabs'
import { publishReadiness } from '@/lib/publish-readiness'
import { RequirementsTab } from './requirements-tab'
import { LineupTab } from './lineup-tab'
import { MarketingTab } from './marketing/marketing-tab'
import { CommunicationTab } from './communication-tab'
import { changeCount } from '@/lib/lineup-changes'
import { SubmissionsTab } from './submissions-tab'
import { ApplicationsCard } from './lineup-ui'
import { loadSubmissions } from './submissions-data'
import { isWaitlisted, showAvailability, spotAvailability } from '@/lib/open-spots'
import { matchesHardRequirements } from '@/lib/booking-rules'
import { getClubSpotTypes } from '@/lib/spot-types-data'
import { activeSpotTypes } from '@/lib/spot-types'
import { canReviewShow, reviewCounts, reviewsForShow } from '@/lib/artist-reviews'
import { LineupReviewPanel, type ReviewableSpot } from '@/components/admin/lineup-review-panel'
import { assertShowAccess } from '@/lib/club-auth'
import { clubLocations } from '@/lib/show-venue-write'
import { showVenue } from '@/lib/show-venue'
import { clubArtistReviews, withClubReview } from '@/lib/club-artist-profile'
import type { AdminTicketType } from '@/lib/admin-ticket-types'
import { sortTicketTypes } from '@/lib/ticket-types'
import type { ShowTicketType } from '@/types/database'
import type { ArtistGender, RequirementCompensationType, RequirementEnergy, RequirementGender, SkillLevel, SubmissionsAudience } from '@/types/database'

type ShowTab = 'overview' | 'lineup' | 'communication' | 'submissions' | 'marketing' | 'tickets'

export default async function ShowDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ tab?: ShowTab; manage?: string; review?: string }>
}) {
  const { id } = await params
  const { tab = 'overview', manage, review } = await searchParams
  const { club_id: showClubId } = await assertShowAccess(id)
  const db = createAdminClient()
  const shouldLoadTickets = tab === 'tickets'
  const shouldLoadRelatedArtists = tab === 'overview' || tab === 'lineup'
  // Komikerne bookeren kan velge selv. Bare Lineup: Overview er lesbar, ikke
  // et sted å booke (Tom, ClickUp «Overview fane»).
  const shouldLoadSelectableArtists = tab === 'lineup'

  const [
    { data: show },
    { data: requirements },
    { data: offers },
    { data: lineup },
    { data: tickets },
    { count: soldTicketCount },
    salesOverview,
    { data: club },
    locations,
    { data: ticketTypeRows },
    { data: ticketTypeCounts },
  ] = await Promise.all([
    db.from('shows').select('*').eq('id', id).single(),
    db.from('show_requirements').select('*').eq('show_id', id).order('lineup_position').order('created_at'),
    db.from('booking_offers').select('*').eq('show_id', id).order('created_at', { ascending: false }),
    db.from('confirmed_spots').select('*').eq('show_id', id),
    shouldLoadTickets
      ? db.from('tickets').select('id, ticket_code, status, customer_id, holder_name, ticket_type_id').eq('show_id', id).limit(500)
      : Promise.resolve({ data: [] as Array<{ id: string; ticket_code: string; status: string; customer_id: string | null; holder_name: string | null; ticket_type_id: string | null }> }),
    // The overview card shows ticket sales, but never the rows — a count is enough.
    tab === 'overview'
      ? db.from('tickets').select('id', { count: 'exact', head: true }).eq('show_id', id).in('status', ['valid', 'used'])
      : Promise.resolve({ count: 0 }),
    // Salgspanelet i Tickets-fanen: stenging, refusjon og sletting.
    shouldLoadTickets
      ? getShowSalesOverview(id).then(toShowSalesOverviewDto)
      : Promise.resolve(null),
    // Taket for prosentavtalene i lineupen — se `percentLimit` på RequirementsTab.
    showClubId
      ? db.from('clubs').select('artist_share_bps').eq('id', showClubId).maybeSingle()
      : Promise.resolve({ data: null as { artist_share_bps: number } | null }),
    // Venue-feltet under Details søker i klubbens lagrede lokasjoner.
    tab === 'overview' ? clubLocations(db, showClubId ?? null) : Promise.resolve([]),
    // Billettypene: editoren under Details, og typen på hver billett.
    tab === 'overview' || shouldLoadTickets
      ? db
          .from('show_ticket_types')
          .select('id, name, price, discount_bps, quantity, promo_code, sales_end_mode, sales_end_days, sales_end_at, position, archived_at, created_at')
          .eq('show_id', id)
      : Promise.resolve({ data: [] as ShowTicketType[] }),
    tab === 'overview' || shouldLoadTickets
      ? db.from('ticket_type_counts').select('ticket_type_id, sold_tickets').eq('show_id', id)
      : Promise.resolve({ data: [] as Array<{ ticket_type_id: string; sold_tickets: number }> }),
  ])

  if (!show) notFound()

  const percentLimit = (club?.artist_share_bps ?? 10000) / 100

  // Klubbens spot-typer til rollemenyene (migrasjon 100). Bare der de vises.
  // Uten klubb (eller uten aktive typer) gjelder standardlista — `undefined`
  // gir komponentene den.
  const clubTypeNames = tab === 'lineup'
    ? activeSpotTypes(await getClubSpotTypes(db, show.club_id)).map((type) => type.name)
    : []
  const spotTypeNames = clubTypeNames.length > 0 ? clubTypeNames : undefined

  const soldByType = new Map((ticketTypeCounts ?? []).map((row) => [row.ticket_type_id, row.sold_tickets]))
  const typeNameById = new Map((ticketTypeRows ?? []).map((type) => [type.id, type.name]))
  const adminTicketTypes: AdminTicketType[] = sortTicketTypes(
    (ticketTypeRows ?? []).filter((type) => !type.archived_at),
  ).map((type) => ({
    id: type.id,
    name: type.name,
    price: type.price,
    discount_bps: type.discount_bps,
    quantity: type.quantity,
    promo_code: type.promo_code,
    sales_end_mode: type.sales_end_mode,
    sales_end_days: type.sales_end_days,
    sales_end_at: type.sales_end_at,
    position: type.position,
    sold: soldByType.get(type.id) ?? 0,
  }))

  // `select('*')` gir `ticket_sales_closed_at` og `deleted_at`. Merkelappen
  // leser samme regel som checkout, så admin og kjøperen aldri er uenige.
  const salesState = toTicketSalesStateDto(ticketSalesState(show))

  // Fetch related artist/requirement data (split queries — no Relationships in DB types)
  const offerArtistIds = [...new Set((offers ?? []).map(o => o.artist_id))]
  const lineupArtistIds = [...new Set((lineup ?? []).map(s => s.artist_id))]
  const allArtistIds = [...new Set([...offerArtistIds, ...lineupArtistIds])]

  // Klubben kan bare booke komikere den har knyttet til seg. Uten denne
  // grensen listet plukkerne alle godkjente komikere på Tickethalo.
  //
  // Må hentes før spørringen under, ikke filtreres etterpå: `limit(250)`
  // ville ellers kuttet listen blant *alle* godkjente komikere, og en klubbs
  // egne kunne falle utenfor kuttet før filteret rakk å se dem.
  // Klubbens egen vurdering av komikerne — roller og energi som kandidat-
  // matematikken under skal matche på, og flagg som gjelder bare her.
  const reviews = shouldLoadSelectableArtists ? await clubArtistReviews(db, showClubId) : new Map()
  const roster = [...reviews.keys()]

  const [{ data: artistRows }, { data: rosterArtists }, { data: bookingExclusions }] = await Promise.all([
    shouldLoadRelatedArtists && allArtistIds.length
      ? db.from('artists').select('id, full_name, stage_name, email, profile_image_url').in('id', allArtistIds)
      : Promise.resolve({ data: [] as Array<{ id: string; full_name: string; stage_name: string | null; email: string; profile_image_url: string | null }> }),
    roster.length > 0
      ? db.from('artists')
        .select('id, full_name, stage_name, email, gender')
        .eq('status', 'approved')
        .in('id', roster)
        .order('full_name')
        .limit(250)
      : Promise.resolve({ data: [] as Array<{ id: string; full_name: string; stage_name: string | null; email: string; gender: ArtistGender | null }> }),
    shouldLoadSelectableArtists
      ? db.from('show_artist_booking_exclusions').select('artist_id').eq('show_id', id)
      : Promise.resolve({ data: [] as Array<{ artist_id: string }> }),
  ])
  const selectableArtists = withClubReview(rosterArtists ?? [], reviews)
  const artistMap = Object.fromEntries((artistRows ?? []).map(a => [a.id, a]))

  // Compute fill status per requirement
  const activeLineup = (lineup ?? []).filter(s => ['confirmed', 'completed', 'paid'].includes(s.status))

  // Ubehandlede søknader på showet. Bare `pending` telles: en søknad som er
  // godtatt eller avslått er ikke noe bookeren skal minnes på. Det er heller
  // ikke ventelisten — når hver åpne plass er full, kan ingen godtas før
  // noen faller fra, og fanen viser dem for seg (se `isWaitlisted`).
  // Hentes på alle faner — tellingen står på «Submissions»-fanen.
  const { data: pendingSubmissions } = await db
    .from('show_submissions')
    .select('artist_id, status')
    .eq('show_id', id)
    .eq('status', 'pending')

  const showClosed = show?.status === 'completed' || show?.status === 'cancelled'
  const bookedArtistIds = new Set(activeLineup.map(spot => spot.artist_id))
  const lineupIsFull = showAvailability((requirements ?? [])
    .filter(r => r.submissions_open)
    .map(r => spotAvailability({
      quantity: r.quantity,
      filled: activeLineup.filter(spot => spot.show_requirement_id === r.id).length,
    }))).waitlist

  const pendingSubmissionTotal = (pendingSubmissions ?? [])
    .filter(row => !isWaitlisted({
      status: row.status,
      isFull: lineupIsFull,
      showClosed,
      alreadyBooked: bookedArtistIds.has(row.artist_id),
    }))
    .length
  const reqFillStatus = (requirements ?? []).map(r => {
    const filled = activeLineup.filter(s => s.show_requirement_id === r.id).length
    const pendingOffers = (offers ?? []).filter(o => o.show_requirement_id === r.id && o.status === 'sent').length
    return { ...r, filled, pendingOffers, isFull: filled >= r.quantity }
  })
  const allSlotsFilled = reqFillStatus.length > 0 && reqFillStatus.every(r => r.isFull)
  const activeArtistIds = new Set(activeLineup.map(spot => spot.artist_id))
  const activeOfferArtistIds = new Set((offers ?? []).filter(o => ['sent', 'accepted'].includes(o.status)).map(o => o.artist_id))
  const declinedArtistIds = new Set((offers ?? []).filter(o => o.status === 'declined').map(o => o.artist_id))
  const expiredArtistIds = new Set((offers ?? []).filter(o => o.status === 'expired').map(o => o.artist_id))
  const excludedArtistIds = new Set((bookingExclusions ?? []).map(row => row.artist_id))

  // Den manuelle lista i booking-kortet. En komiker admin selv har tatt av
  // plakaten skal fortsatt kunne velges igjen — det var admin sitt eget grep,
  // ikke et nei. Har komikeren derimot takket nei, blir hen borte, så ingen
  // dytter hen inn i et show hen allerede har svart på.
  const bookingCandidates = selectableArtists.filter(artist =>
    !activeArtistIds.has(artist.id)
    && !activeOfferArtistIds.has(artist.id)
    && !declinedArtistIds.has(artist.id),
  )

  // Automatikken har et strengere sett: den skal verken plage dem admin har
  // fjernet, eller dem som lot tilbudet gå ut på tid.
  const automationCandidates = bookingCandidates.filter(artist =>
    !excludedArtistIds.has(artist.id) && !expiredArtistIds.has(artist.id),
  )
  const energyRelaxationSuggestions = Object.fromEntries(
    (requirements ?? []).flatMap((requirement) => {
      const status = reqFillStatus.find((row) => row.id === requirement.id)
      if (!status || status.isFull || status.pendingOffers > 0 || requirement.energy_level === 'any') return []

      // Kravene til *plassen*, med energien åpnet. Kveldens krav — opptatt,
      // og kollisjon med et annet show — er ikke med, så tallet er et øvre
      // anslag. Varsellisten på showoversikten regner med alt, og er den
      // som teller riktig.
      const openEnergy = {
        role_name: requirement.role_name,
        energy_level: 'any',
        required_gender: requirement.required_gender ?? 'any',
        min_skill: (requirement.min_skill ?? null) as SkillLevel | null,
      }
      const baseMatches = automationCandidates.filter((artist) => matchesHardRequirements(artist, openEnergy))
      const strictCount = baseMatches.filter((artist) => artist.admin_energy_level === requirement.energy_level).length
      const anyEnergyCount = baseMatches.length

      return strictCount === 0
        ? [[requirement.id, { candidates: anyEnergyCount }]]
        : []
    })
  )

  // Plasser der ingen når opp til nivået. Samme regning som energien over:
  // plassens krav, uten kveldens, så tallet er et øvre anslag.
  const skillRelaxationSuggestions = Object.fromEntries(
    (requirements ?? []).flatMap((requirement) => {
      const status = reqFillStatus.find((row) => row.id === requirement.id)
      const minimum = (requirement.min_skill ?? null) as SkillLevel | null
      if (!status || status.isFull || status.pendingOffers > 0 || !minimum || minimum <= 1) return []

      const criteria = {
        role_name: requirement.role_name,
        energy_level: requirement.energy_level,
        required_gender: requirement.required_gender ?? 'any',
      }
      const strictCount = automationCandidates
        .filter((artist) => matchesHardRequirements(artist, { ...criteria, min_skill: minimum })).length
      const openCount = automationCandidates.filter((artist) => matchesHardRequirements(artist, criteria)).length

      return strictCount === 0 && openCount > 0
        ? [[requirement.id, { candidates: openCount }]]
        : []
    })
  )

  // Hvor mange på klubbens liste som passer hver plass, med og uten
  // nivåkravet. Vises under kriteriene før bookingen starter, så et for
  // strengt nivå synes før det blir en tom plass.
  const requirementMatchCounts = Object.fromEntries(
    (requirements ?? []).map((requirement) => {
      const criteria = {
        role_name: requirement.role_name,
        energy_level: requirement.energy_level,
        required_gender: requirement.required_gender ?? 'any',
      }
      const withoutSkill = selectableArtists.filter((artist) => matchesHardRequirements(artist, criteria))
      const total = withoutSkill.filter((artist) =>
        matchesHardRequirements(artist, { ...criteria, min_skill: (requirement.min_skill ?? null) as SkillLevel | null }),
      ).length
      return [requirement.id, { total, withoutSkill: withoutSkill.length }]
    })
  )

  const offerStats = {
    total: (offers ?? []).length,
    sent: (offers ?? []).filter(o => o.status === 'sent').length,
    accepted: (offers ?? []).filter(o => o.status === 'accepted').length,
    declined: (offers ?? []).filter(o => o.status === 'declined').length,
  }


  const TABS: { key: ShowTab; label: string; badge?: number }[] = [
    // Applications før Lineup, og samme ord som komikerne ser (Tom, ClickUp
    // 2026-12-01). Nøkkelen er fortsatt `submissions`, så lenkene virker.
    { key: 'overview', label: 'Overview' },
    { key: 'submissions', label: 'Applications', badge: pendingSubmissionTotal || undefined },
    { key: 'lineup', label: 'Lineup', badge: (offerStats.sent || activeLineup.length) ? Math.max(offerStats.sent, activeLineup.length) : undefined },
    // Tallet er endringer lineupen ikke har fått beskjed om — se lib/lineup-changes.ts.
    { key: 'communication', label: 'Communication', badge: changeCount(show.lineup_change_notice) || undefined },
    { key: 'marketing', label: 'Marketing' },
    { key: 'tickets', label: 'Tickets' },
  ]

  const STATUS_COLORS: Record<string, string> = {
    sent: 'bg-amber-100 text-amber-700',
    accepted: 'bg-emerald-100 text-emerald-700',
    declined: 'bg-red-100 text-red-700',
    expired: 'bg-zinc-100 text-zinc-500',
    filled_by_other: 'bg-orange-100 text-orange-700',
    cancelled: 'bg-zinc-100 text-zinc-400',
    confirmed: 'bg-emerald-100 text-emerald-700',
    completed: 'bg-sky-100 text-sky-700',
    paid: 'bg-purple-100 text-purple-700',
    valid: 'bg-emerald-100 text-emerald-700',
    used: 'bg-zinc-100 text-zinc-500',
    refunded: 'bg-orange-100 text-orange-700',
  }

  const SHOW_STATUS_COLORS: Record<string, string> = {
    draft: 'bg-zinc-100 text-zinc-600',
    booking: 'bg-amber-100 text-amber-700',
    fullbooked: 'bg-purple-100 text-purple-700',
    published: 'bg-emerald-100 text-emerald-700',
    completed: 'bg-sky-100 text-sky-700',
    cancelled: 'bg-red-100 text-red-700',
  }

  const SHOW_STATUS_LABELS: Record<string, string> = {
    draft: 'Planning', booking: 'Booking', fullbooked: 'Lineup ready',
    published: 'Published', completed: 'Completed', cancelled: 'Cancelled',
  }

  const ticketsSold = soldTicketCount ?? 0
  const bookingSpots = tab === 'overview'
    ? buildBookingSpots({
      requirements: requirements ?? [],
      confirmedSpots: lineup ?? [],
      offers: offers ?? [],
      artistName: (artistId) => {
        const artist = artistMap[artistId]
        return artist ? artist.stage_name ?? artist.full_name : 'Unknown artist'
      },
      currency: show.currency,
    })
    : []

  const submissionsView = tab === 'submissions'
    ? await loadSubmissions(db, {
      showId: id,
      clubId: showClubId,
      showStatus: show.status,
      currency: show.currency,
      requirements: requirements ?? [],
      lineup: lineup ?? [],
      offers: offers ?? [],
    })
    : null

  // Etter showet: «Hvordan gikk det?». Vurderingen endrer scoren, og scoren
  // avgjør hvem som får tilbud på neste show — se lib/artist-reviews.ts.
  const reviewable = tab === 'lineup' && canReviewShow(show.date)
  const reviewRows: ReviewableSpot[] = reviewable ? await (async () => {
    const showReviews = await reviewsForShow(db, id)
    const artistIds = activeLineup.map((spot) => spot.artist_id)
    const [counts, { data: nameRows }] = await Promise.all([
      reviewCounts(db, showClubId, artistIds),
      artistIds.length > 0
        ? db.from('artists').select('id, full_name, stage_name').in('id', artistIds)
        : Promise.resolve({ data: [] as Array<{ id: string; full_name: string; stage_name: string | null }> }),
    ])
    const nameById = new Map((nameRows ?? []).map((row) => [row.id, row]))

    return activeLineup.map((spot) => {
      const artist = nameById.get(spot.artist_id)
      const requirement = (requirements ?? []).find((req) => req.id === spot.show_requirement_id)
      return {
        spotId: spot.id,
        artistName: artist ? artist.stage_name ?? artist.full_name : 'Unknown comedian',
        roleName: requirement?.role_name ?? null,
        rating: showReviews.get(spot.id)?.rating ?? null,
        notes: showReviews.get(spot.id)?.notes ?? null,
        reviewCount: counts.get(spot.artist_id) ?? 0,
      }
    })
  })() : []

  const showLocation = showVenue(show).line

  return (
    <div>
      <AdminHeader
        title={show.title}
        description={[show.date, showLocation].filter(Boolean).join(' · ')}
        actions={
          <div className="flex items-center gap-2">
            <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${SHOW_STATUS_COLORS[show.status]}`}>
              {SHOW_STATUS_LABELS[show.status] ?? show.status}
            </span>
            {/* Et show som ikke er publisert selger ikke — da sier merkelappen ingenting nytt. */}
            {salesState.kind !== 'unavailable' && <TicketSalesChip sales={salesState} className="hidden sm:inline" />}
            <Link href="/admin-app/shows" className="text-xs text-muted-foreground hover:text-foreground transition-colors">
              ← <span className="sr-only sm:not-sr-only">Back</span>
            </Link>
            {/* På mobil ligger «Delete show» i Tickets-fanen; her tar den plassen fra tittelen. */}
            <span className="hidden sm:contents">
              <Link href={`/admin-app/shows/new?from=${show.id}`} className="mr-2 text-xs font-medium hover:underline">Duplicate</Link>
              <DeleteShowDialog showId={show.id} showTitle={show.title} />
            </span>
          </div>
        }
      />

      <ShowTabs showId={id} active={tab} tabs={TABS} />

      <div className="p-4 sm:p-6">

        {/* ══════════════════ OVERVIEW ══════════════════ */}
        {tab === 'overview' && (
          <OverviewTab
            show={show}
            spots={bookingSpots}
            ticketsSold={ticketsSold}
            hasRequirements={(requirements ?? []).length > 0}
            allSlotsFilled={allSlotsFilled}
            locations={locations}
            ticketTypes={adminTicketTypes}
            updateShowDetailsAction={updateShowDetailsAction}
          />
        )}

        {/* ══════════════════ LINEUP ══════════════════ */}
        {tab === 'lineup' && reviewRows.length > 0 && (
          <LineupReviewPanel showId={show.id} spots={reviewRows} />
        )}

        {tab === 'lineup' && show.status === 'draft' && activeLineup.length > 0 && (
          <Link
            className="text-sm underline"
            href={`/admin-app/shows/${show.id}?tab=lineup${manage === 'confirmed' ? '' : '&manage=confirmed'}`}
          >
            {manage === 'confirmed' ? 'Back to planning' : 'Manage confirmed comedians'}
          </Link>
        )}

        {tab === 'lineup' && (
          show.status === 'draft' && !(manage === 'confirmed' && activeLineup.length > 0)
            ? <RequirementsTab
                key={(requirements ?? []).map((r) => [
                  r.id,
                  r.lineup_position,
                  r.role_name,
                  r.energy_level,
                  r.required_gender ?? 'any',
                  r.min_skill ?? '',
                  r.duration_minutes ?? '',
                  r.compensation_type ?? '',
                  r.compensation_amount ?? '',
                  r.compensation_percent ?? '',
                  r.locked ? 'locked' : '',
                ].join(':')).join('|')}
                showId={show.id}
                reviewLineup={review === '1'}
                showStatus={show.status}
                showCurrency={show.currency}
                requirements={(requirements ?? []).map((r) => ({
                  id: r.id,
                  lineup_position: r.lineup_position,
                  role_name: r.role_name,
                  energy_level: r.energy_level as RequirementEnergy,
                  required_gender: (r.required_gender ?? 'any') as RequirementGender,
                  min_skill: (r.min_skill ?? null) as SkillLevel | null,
                  duration_minutes: r.duration_minutes ?? null,
                  compensation_type: (r.compensation_type ?? null) as RequirementCompensationType | null,
                  compensation_amount: r.compensation_amount ?? null,
                  compensation_percent: r.compensation_percent ?? null,
                  locked: r.locked ?? false,
                  quantity: r.quantity,
                  confirmedNames: activeLineup
                    .filter(spot => spot.show_requirement_id === r.id)
                    .map(spot => artistMap[spot.artist_id]?.stage_name ?? artistMap[spot.artist_id]?.full_name ?? 'Comedian'),
                  pendingRequests: (offers ?? [])
                    .filter(o => o.show_requirement_id === r.id && o.status === 'sent')
                    .map(o => ({
                      id: o.id,
                      name: artistMap[o.artist_id]?.stage_name ?? artistMap[o.artist_id]?.full_name ?? 'Comedian',
                    })),
                }))}
                percentLimit={percentLimit}
                matchCounts={requirementMatchCounts}
                spotTypeNames={spotTypeNames}
                chooseArtists={bookingCandidates.map((artist) => ({
                  id: artist.id,
                  full_name: artist.full_name,
                  stage_name: artist.stage_name,
                  category: artist.category,
                }))}
              />
            : <LineupTab
                showId={show.id}
                showTitle={show.title}
                showStatus={show.status}
                showCurrency={show.currency}
                requirements={(requirements ?? []).map(r => ({
                  id: r.id,
                  role_name: r.role_name,
                  quantity: r.quantity,
                  lineup_position: r.lineup_position,
                  energy_level: r.energy_level as RequirementEnergy,
                  required_gender: (r.required_gender ?? 'any') as RequirementGender,
                  min_skill: (r.min_skill ?? null) as SkillLevel | null,
                  duration_minutes: r.duration_minutes ?? null,
                  rebook_paused_at: r.rebook_paused_at ?? null,
                  auto_started_at: r.auto_started_at ?? null,
                  locked: r.locked ?? false,
                  compensation_type: (r.compensation_type ?? null) as RequirementCompensationType | null,
                  compensation_amount: r.compensation_amount ?? null,
                  compensation_percent: r.compensation_percent ?? null,
                }))}
                confirmedSpots={(lineup ?? []).map(s => ({
                  id: s.id,
                  artist_id: s.artist_id,
                  show_requirement_id: s.show_requirement_id,
                  status: s.status,
                  fee_amount: s.fee_amount ?? null,
                  currency: s.currency ?? null,
                }))}
                allOffers={(offers ?? []).map(o => ({
                  id: o.id,
                  artist_id: o.artist_id,
                  show_requirement_id: o.show_requirement_id ?? null,
                  status: o.status,
                  sent_at: o.sent_at ?? null,
                }))}
                artistMap={artistMap as Record<string, { id: string; full_name: string; stage_name: string | null; email: string; profile_image_url: string | null }>}
                selectableArtists={selectableArtists
                  .filter(a => !activeArtistIds.has(a.id) && !declinedArtistIds.has(a.id))
                  // Score blir igjen på serveren — motoren trenger den, bookeren skal ikke se den.
                  .map(({ id, full_name, stage_name, email }) => ({ id, full_name, stage_name, email }))}
                energyRelaxationSuggestions={energyRelaxationSuggestions}
                skillRelaxationSuggestions={skillRelaxationSuggestions}
                allSlotsFilled={allSlotsFilled}
                publishReadiness={publishReadiness(show)}
                removedArtistIds={[...excludedArtistIds]}
                percentLimit={percentLimit}
              />
        )}

        {/* ══════════════════ COMMUNICATION ══════════════════ */}
        {tab === 'communication' && <CommunicationTab showId={show.id} />}

        {/* ══════════════════ SUBMISSIONS ══════════════════ */}
        {tab === 'submissions' && submissionsView && (
          <SubmissionsTab
            showId={show.id}
            view={submissionsView}
            settings={
              <ApplicationsCard
                showId={show.id}
                open={(requirements ?? []).some((r) => r.submissions_open)}
                hasSpots={(requirements ?? []).length > 0}
                audience={(show.submissions_audience ?? 'roster') as SubmissionsAudience}
                closeAt={show.submissions_close_at ?? null}
                rosterSize={roster.length}
                disabled={show.status === 'completed' || show.status === 'cancelled'}
              />
            }
          />
        )}

        {/* ══════════════════ MARKETING ══════════════════ */}
        {tab === 'marketing' && <MarketingTab showId={id} />}

        {/* ══════════════════ TICKETS ══════════════════ */}
        {tab === 'tickets' && (
          <>
          {salesOverview && <ShowSalesPanel overview={salesOverview} />}
          <div className="flex items-center justify-between mb-4">
            <div>
              <p className="text-sm font-semibold text-muted-foreground">
                {tickets?.length ?? 0} tickets
              </p>
              {/* Solgt per type — bare når det er flere å skille mellom. */}
              {(ticketTypeRows ?? []).length > 1 && (
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {sortTicketTypes(ticketTypeRows ?? [])
                    .map((type) => `${type.name}: ${soldByType.get(type.id) ?? 0}${type.quantity !== null ? `/${type.quantity}` : ''}`)
                    .join(' · ')}
                </p>
              )}
            </div>
            <Link
              href={`/admin-app/scanner/${id}`}
              target="_blank"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 transition-colors"
            >
              📷 Open scanner
            </Link>
          </div>
          <div className="rounded-lg border overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-muted/30 border-b text-xs text-muted-foreground">
                  <th className="text-left px-4 py-2.5 font-medium">Guest</th>
                  <th className="text-left px-4 py-2.5 font-medium">Type</th>
                  <th className="text-left px-4 py-2.5 font-medium">Ticket code</th>
                  <th className="text-left px-4 py-2.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {(tickets ?? []).map((t) => (
                  <tr key={t.id} className="border-b last:border-0">
                    <td className="px-4 py-3">
                      {t.holder_name ?? <span className="text-muted-foreground">—</span>}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {(t.ticket_type_id && typeNameById.get(t.ticket_type_id)) ?? '—'}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tracking-wider">{formatTicketCode(t.ticket_code)}</td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_COLORS[t.status] ?? ''}`}>{t.status}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!tickets?.length && (
              <p className="text-center py-12 text-muted-foreground text-sm">No tickets sold yet.</p>
            )}
          </div>
          </>
        )}
      </div>
    </div>
  )
}
