import Link from 'next/link'
import { formatMoney, getCurrentArtist } from '@/lib/artist-portal'
import { requirementFeeLabel } from '@/lib/booking-spots'
import { formatDuration } from '@/lib/spot-duration'
import { gigTypesText } from '@/lib/gig-types'
import { cn } from '@/lib/utils'
import { BookingOfferStatusToast } from '../booking-offers/status-toast'
import { OfferButtons } from '@/components/artist/offer-buttons'
import { Chip, Empty, PageHeader, Panel, Row, portalButton } from '@/components/artist/portal-ui'
import { venueSuffix } from '@/lib/show-venue'
import { canWithdrawFromSpot, SPOT_WITHDRAWAL_NOTICE_HOURS } from '@/lib/booking-schedule'
import { WithdrawSpotButton } from '@/components/artist/withdraw-spot-button'

const OFFER_STATUS_LABELS: Record<string, string> = {
  sent: 'Awaiting response',
  accepted: 'Accepted',
  declined: 'Declined',
  filled_by_other: 'Filled by other',
  expired: 'Expired',
  cancelled: 'Cancelled',
}

const VIEWS = [
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'previous', label: 'Previous' },
  { value: 'cancelled', label: 'Cancelled' },
] as const

export default async function ConfirmedBookingsPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; status?: string }>
}) {
  const { view = 'upcoming', status } = await searchParams
  const { artist, db } = await getCurrentArtist()
  const [{ data: spots }, { data: offers }] = await Promise.all([
    db.from('confirmed_spots').select('*').eq('artist_id', artist.id).order('created_at', { ascending: false }),
    db.from('booking_offers').select('*').eq('artist_id', artist.id).order('created_at', { ascending: false }),
  ])
  const showIds = [...new Set([
    ...(spots ?? []).map((spot) => spot.show_id),
    ...(offers ?? []).map((offer) => offer.show_id),
  ])]
  const { data: shows } = showIds.length > 0
    ? await db.from('shows').select('id, title, date, start_time, venue_name, venue_address, status, gig_types').in('id', showIds)
    : { data: [] }
  const showMap = new Map((shows ?? []).map((show) => [show.id, show]))

  /* Tilbud fra før honoraret ble kopiert til raden — og alle prosentavtaler,
     som ikke har noe beløp — leser honoraret fra lineup-plassen i stedet.
     Plassen gir også typen og minuttene, på tilbud og bookinger begge. */
  const requirementIds = [...new Set([
    ...(offers ?? []).flatMap((offer) => offer.show_requirement_id ?? []),
    ...(spots ?? []).flatMap((spot) => spot.show_requirement_id ?? []),
  ])]
  const { data: requirements } = requirementIds.length > 0
    ? await db
        .from('show_requirements')
        .select('id, role_name, duration_minutes, compensation_type, compensation_amount, compensation_percent')
        .in('id', requirementIds)
    : { data: [] }
  const requirementMap = new Map((requirements ?? []).map((req) => [req.id, req]))
  /** «Headliner · 15 min» — det komikeren sier ja til. Varigheten bare når den er satt. */
  const spotLabel = (requirementId: string | null) => {
    const req = requirementId ? requirementMap.get(requirementId) : null
    if (!req) return null
    return [req.role_name, formatDuration(req.duration_minutes)].filter(Boolean).join(' · ') || null
  }
  const offerFee = (offer: { fee_amount: number | null; currency: string; show_requirement_id: string | null }) => {
    if (offer.fee_amount != null) return formatMoney(offer.fee_amount, offer.currency)
    const req = offer.show_requirement_id ? requirementMap.get(offer.show_requirement_id) : null
    return req ? requirementFeeLabel(req, offer.currency || 'NOK') : 'Not set'
  }

  const today = new Date().toISOString().slice(0, 10)
  const activeOffers = (offers ?? []).filter((offer) => {
    const show = showMap.get(offer.show_id)
    return offer.status === 'sent' && !(show?.date && show.date < today)
  })

  const matches = (spot: (typeof spots extends null ? never : NonNullable<typeof spots>)[number], value: string) => {
    const show = showMap.get(spot.show_id)
    if (value === 'cancelled') return spot.status === 'cancelled'
    if (value === 'previous') return spot.status !== 'cancelled' && Boolean(show?.date) && show!.date < today
    return spot.status !== 'cancelled' && (!show?.date || show.date >= today)
  }

  const filtered = (spots ?? []).filter((spot) => matches(spot, view))
  const total = filtered.reduce((sum, spot) => sum + (spot.fee_amount ?? 0), 0)
  const currency = filtered[0]?.currency ?? 'NOK'

  return (
    <>
      <BookingOfferStatusToast status={status} />
      <PageHeader
        title="Bookings"
        description="Reply to offers and keep track of your shows."
      />

      {status && <StatusMessage status={status} />}

      <Panel
        title={activeOffers.length > 0 ? `${activeOffers.length} offers awaiting response` : 'Offers'}
        description={activeOffers.length > 0 ? 'Reply yes or no. When you say yes, the show moves to confirmed bookings.' : undefined}
      >
        {(offers ?? []).length === 0 ? (
          <Empty>No offers yet.</Empty>
        ) : (
          <div className="flex flex-col gap-2">
            {(offers ?? []).map((offer) => {
              const show = showMap.get(offer.show_id)
              const showPast = show?.date ? show.date < today : false
              const active = offer.status === 'sent' && !showPast

              return (
                <Row key={offer.id} muted={showPast}>
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-medium">{show?.title ?? 'Show'}</p>
                    <p className="mt-0.5 truncate text-[13px] text-[var(--ev-muted)]">
                      {show?.date ? formatDate(show.date) : 'Date coming'}
                      {venueSuffix(show)}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <Chip tone={active ? 'accent' : 'neutral'}>
                        {OFFER_STATUS_LABELS[offer.status] ?? offer.status.replaceAll('_', ' ')}
                      </Chip>
                      <Chip>{offerFee(offer)}</Chip>
                      {spotLabel(offer.show_requirement_id) && <Chip>{spotLabel(offer.show_requirement_id)}</Chip>}
                      {gigTypesText(show?.gig_types) && <Chip>{gigTypesText(show?.gig_types)}</Chip>}
                    </div>
                  </div>

                  {active ? (
                    <OfferButtons token={offer.token} />
                  ) : (
                    <Link href={`/artist-app/booking-offers/${offer.token}`} className={portalButton.secondary}>
                      Open
                    </Link>
                  )}
                </Row>
              )
            })}
          </div>
        )}
      </Panel>

      {/* Samme chip-mønster som filtrene på den offentlige eventlisten */}
      <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:px-0 [&::-webkit-scrollbar]:hidden">
        {VIEWS.map((option) => {
          const active = view === option.value
          const count = (spots ?? []).filter((spot) => matches(spot, option.value)).length
          return (
            <Link
              key={option.value}
              href={`/artist-app/bookings?view=${option.value}`}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[13px] transition-colors',
                active
                  ? 'bg-[var(--ev-accent-fill)] font-semibold text-[var(--ev-accent-ink)]'
                  : 'bg-[var(--ev-card)] text-[var(--ev-muted)] hover:bg-[var(--ev-card-hover)] hover:text-[var(--ev-text)]'
              )}
            >
              {option.label}
              <span className={cn('tabular-nums', active ? 'opacity-70' : 'text-[var(--ev-faint)]')}>
                {count}
              </span>
            </Link>
          )
        })}
      </div>

      <Panel
        title={`${filtered.length} ${filtered.length === 1 ? 'booking' : 'bookings'}`}
        actions={
          total > 0 && view !== 'cancelled' ? (
            <span className="text-[14px] font-medium tabular-nums">
              {formatMoney(total, currency)} total
            </span>
          ) : undefined
        }
      >
        {filtered.length === 0 ? (
          <Empty>No bookings in this view.</Empty>
        ) : (
          <div className="flex flex-col gap-2">
            {filtered.map((spot) => {
              const show = showMap.get(spot.show_id)
              return (
                <Row key={spot.id} muted={spot.status === 'cancelled'}>
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-medium">{show?.title ?? 'Show'}</p>
                    <p className="mt-0.5 truncate text-[13px] text-[var(--ev-muted)]">
                      {show?.date ? formatDate(show.date) : 'Date coming'}
                      {show?.start_time ? ` · ${show.start_time.slice(0, 5)}` : ''}
                      {venueSuffix(show)}
                    </p>
                    {spotLabel(spot.show_requirement_id) && (
                      <p className="mt-0.5 truncate text-[13px] text-[var(--ev-muted)]">{spotLabel(spot.show_requirement_id)}</p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Chip tone={spot.status === 'confirmed' ? 'accent' : 'neutral'}>
                      {spot.status === 'confirmed' ? 'Confirmed' : spot.status}
                    </Chip>
                    {/* Prosentavtaler har ikke noe beløp — da står avtalen, ikke «0 kr». */}
                    <span className="text-[14px] font-medium tabular-nums">
                      {offerFee(spot)}
                    </span>
                    {/* Avmelding fram til 48 timer før — etter det går det gjennom klubben. */}
                    {spot.status === 'confirmed' && show && (!show.date || show.date >= today) && (
                      canWithdrawFromSpot(show) ? (
                        <WithdrawSpotButton spotId={spot.id} showTitle={show.title ?? 'the show'} />
                      ) : (
                        <span className="text-[12px] text-[var(--ev-faint)]">
                          Less than {SPOT_WITHDRAWAL_NOTICE_HOURS} h to go — contact the club to withdraw
                        </span>
                      )
                    )}
                  </div>
                </Row>
              )
            })}
          </div>
        )}
      </Panel>
    </>
  )
}

const STATUS_MESSAGES: Record<string, string> = {
  accepted: 'You are confirmed for the show. Details are under upcoming bookings.',
  filled_by_other: 'The spot was filled by another comedian before you could confirm.',
  already_booked: 'You are already confirmed for this show.',
  conflict: 'You have already accepted another show that evening, so this spot could not be confirmed.',
  declined: 'The offer is declined.',
}

function StatusMessage({ status }: { status: string }) {
  const text = STATUS_MESSAGES[status] ?? 'Status is updated.'

  return (
    <p className="bg-[var(--ev-card)] px-5 py-4 text-[14px] font-medium" style={{ borderRadius: 'var(--ev-r-art)' }}>
      {text}
    </p>
  )
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(value))
}
