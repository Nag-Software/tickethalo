import Link from 'next/link'
import { ShowBookingCard } from '@/components/admin/show-booking-card'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { PublishShowDialog } from '@/components/admin/publish-show-dialog'
import { ShowDetailsForm } from './show-details-form'
import { TicketTypesEditor } from './ticket-types-editor'
import { MoveToPlanningButton } from './move-to-planning-button'
import type { AdminTicketType } from '@/lib/admin-ticket-types'
import { publishReadiness } from '@/lib/publish-readiness'
import { appPath } from '@/lib/app-url'
import type { BookingSpot } from '@/lib/booking-spots'
import type { VenueLocation } from '@/lib/show-venue'
import { ticketSalesNote, toTicketSalesStateDto } from '@/lib/show-sales-shared'
import { ticketSalesState } from '@/lib/ticket-sales'
import type { ShowStatus } from '@/types/database'
import { normalizeGigTypes } from '@/lib/gig-types'

type OverviewShow = {
  id: string
  title: string
  slug: string
  date: string
  start_time: string | null
  end_time: string | null
  venue_name: string | null
  venue_address: string | null
  club_location_id: string | null
  description: string | null
  gig_types?: string[] | null
  capacity: number | null
  ticket_price: number | null
  currency: string
  status: ShowStatus
  poster_url: string | null
  ticket_sales_closed_at: string | null
  deleted_at: string | null
}

/**
 * The show's overview: the same booking card the shows list draws, next to one
 * plain section that both shows and edits every detail the show is built from.
 *
 * The lineup here is read-only. Working on it in two places confused the
 * bookers (Tom, ClickUp «Overview fane»): choosing comedians, locking spots
 * and the offer queue all live on the Lineup tab.
 */
export function OverviewTab({
  show,
  spots,
  ticketsSold,
  hasRequirements,
  allSlotsFilled,
  locations,
  ticketTypes,
  updateShowDetailsAction,
}: {
  show: OverviewShow
  /** Showets aktive billettyper, med antall solgt. */
  ticketTypes: AdminTicketType[]
  /** Klubbens lagrede lokasjoner, til Venue-feltet. */
  locations: VenueLocation[]
  spots: BookingSpot[]
  ticketsSold: number
  hasRequirements: boolean
  allSlotsFilled: boolean
  updateShowDetailsAction: React.ComponentProps<typeof ShowDetailsForm>['action']
}) {
  // Solgt-tallet alene sier ikke om salget står stille fordi det ikke har
  // åpnet ennå, eller fordi bookeren har stengt det.
  const salesNote = ticketSalesNote(toTicketSalesStateDto(ticketSalesState(show)))

  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <div className="space-y-2">
        <ShowBookingCard
          linked={false}
          compact
          show={{
            id: show.id,
            title: show.title,
            date: show.date,
            status: show.status,
            posterUrl: show.poster_url,
            capacity: show.capacity,
            soldTickets: ticketsSold,
            ticketSalesNote: salesNote,
            spots,
          }}
        />
        {hasRequirements && !['completed', 'cancelled'].includes(show.status) && (
          <Button variant="outline" size="sm" asChild className="w-full">
            <Link href={`/admin-app/shows/${show.id}?tab=lineup`}>Work on the lineup →</Link>
          </Button>
        )}
      </div>

      <section className="space-y-6">
        <ShowDetailsForm
          showId={show.id}
          currency={show.currency}
          // Domenet leses på serveren (`APP_URL`), så lenken i feltet er den
          // samme som i e-postene — og lik i server- og klientrenderingen.
          eventsBaseUrl={appPath('/events/')}
          action={updateShowDetailsAction}
          locations={locations}
          ticketTypes={<TicketTypesEditor showId={show.id} currency={show.currency} initialTypes={ticketTypes} />}
          initialValues={{
            title: show.title,
            slug: show.slug,
            date: show.date,
            start_time: (show.start_time ?? '').slice(0, 5),
            end_time: (show.end_time ?? '').slice(0, 5),
            venue_name: show.venue_name ?? '',
            venue_address: show.venue_address ?? '',
            club_location_id: show.club_location_id ?? '',
            save_location: '',
            capacity: show.capacity == null ? '' : String(show.capacity),
            description: show.description ?? '',
            gig_types: normalizeGigTypes(show.gig_types).join(','),
          }}
        />

        <Separator />

        <div className="space-y-2">
          <h2 className="text-sm font-semibold">Booking</h2>
          {show.status === 'draft' && !hasRequirements && (
            <Button variant="outline" size="sm" asChild className="w-full border-dashed">
              <Link href={`/admin-app/shows/${show.id}?tab=lineup`}>+ Add requirements first</Link>
            </Button>
          )}
          {allSlotsFilled && ['draft', 'booking', 'fullbooked'].includes(show.status) && (
            <div className="space-y-2 rounded-lg border border-purple-300/50 bg-purple-50 px-3 py-3 dark:bg-purple-950/20">
              <p className="text-xs leading-relaxed text-purple-700 dark:text-purple-400">
                The lineup is full. The show is not published yet — nothing goes live and no tickets are sold
                until you publish it.
              </p>
              <PublishShowDialog
                showId={show.id}
                showTitle={show.title}
                readiness={publishReadiness(show)}
                className="w-full"
              />
            </div>
          )}
          {['booking', 'fullbooked'].includes(show.status) && <MoveToPlanningButton showId={show.id} />}
          {show.status === 'published' && (
            <Button variant="outline" size="sm" asChild className="w-full">
              <Link href={`/events/${show.slug}`} target="_blank">🔗 View event page</Link>
            </Button>
          )}
        </div>
      </section>
    </div>
  )
}
