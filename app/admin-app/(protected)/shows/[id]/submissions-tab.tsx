'use client'

import * as React from 'react'
import Link from 'next/link'
import { artistProfileHref } from '@/lib/artist-profile-back'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Check, ChevronDown, ChevronRight, Inbox, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { RoleIcon } from '@/components/admin/show-booking-card'
import {
  approveSubmissionAction,
  declineSubmissionAction,
  reopenSubmissionAction,
} from '@/lib/actions/submissions'
import { LineupCallout, SpotNumber, spotCardClass } from './lineup-ui'
import type { SubmissionGroup, SubmissionItem, SubmissionSpot, SubmissionsView } from './submissions-data'

/**
 * Søknadsfanen: komikerne som har søkt på showet.
 *
 * Komikeren søker på showet, ikke en plass, så det er én liste. Bookeren
 * velger plassen i det hen godkjenner — «Approve» åpner plassene som har
 * ledige seter (prosjektleder, 2026-11-15). Hver søknad er én rad: hvem
 * (lenke til profilen), hva hen skrev, og ja eller nei.
 *
 * Når hver åpne plass er full, står de ubesvarte under «Waitlist». Klubben
 * kan ikke si ja før noen faller fra, så de skal ikke telle som noe som
 * venter på svar — men de skal være lette å finne den dagen et sete åpner.
 */

type Filter = 'waiting' | 'waitlist' | 'handled' | 'all'

const GROUPS: { key: SubmissionGroup; label: string; hint: string }[] = [
  { key: 'regular', label: 'Regular comedians', hint: 'On your roster.' },
  { key: 'guest', label: 'Guests', hint: 'On your roster as guests.' },
  { key: 'new', label: 'Need approval', hint: 'Not on your roster yet. Automatic booking skips them until you approve. Approving adds them to your club.' },
]

const OPEN_STATUSES = new Set(['pending', 'shortlisted'])
const PILL_CLASS = 'inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-xs font-medium'

function isOpen(item: SubmissionItem) {
  return OPEN_STATUSES.has(item.status)
}

function isWaiting(item: SubmissionItem) {
  return isOpen(item) && !item.waitlist
}

function matchesFilter(item: SubmissionItem, filter: Filter) {
  switch (filter) {
    case 'waiting': return isWaiting(item)
    case 'waitlist': return item.waitlist
    case 'handled': return !isOpen(item)
    default: return true
  }
}

/** Hva som skjedde med en behandlet søknad — og med tilbudet den ble. */
function outcome(item: SubmissionItem): { label: string; className: string } {
  switch (item.status) {
    case 'accepted':
      switch (item.offerStatus) {
        case 'accepted':
          return { label: 'Booked', className: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400' }
        case 'declined':
          return { label: 'Turned down the offer', className: 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-400' }
        case 'expired':
          return { label: 'Offer expired', className: 'bg-muted text-muted-foreground' }
        case 'cancelled':
          return { label: 'Offer cancelled', className: 'bg-muted text-muted-foreground' }
        case 'filled_by_other':
          return { label: 'Spot went to someone else', className: 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-400' }
        default:
          return { label: 'Offer sent', className: 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-400' }
      }
    case 'declined':
      return { label: 'Declined', className: 'bg-muted text-muted-foreground' }
    case 'withdrawn':
      return { label: 'Withdrew', className: 'bg-muted text-muted-foreground' }
    case 'filled_by_other':
      return { label: 'Spot filled', className: 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-400' }
    default:
      return { label: 'Waiting', className: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-400' }
  }
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('')
}

export function SubmissionsTab({
  showId,
  view,
  settings,
}: {
  showId: string
  view: SubmissionsView
  /** Søknadsinnstillingene øverst — `ApplicationsCard`, tegnet av siden. */
  settings?: React.ReactNode
}) {
  const allItems = view.items
  const waitingCount = allItems.filter(isWaiting).length
  const waitlistCount = allItems.filter((item) => item.waitlist).length
  const handledCount = allItems.filter((item) => !isOpen(item)).length
  const offersSent = allItems.filter((item) => item.status === 'accepted').length
  const openSpots = view.spots.filter((spot) => spot.open)
  // Plassene bookeren kan gi en søker: åpne, med minst ett ledig sete.
  const freeSpots = openSpots.filter((spot) => spot.filled < spot.quantity)
  const seatsLeft = freeSpots.reduce((sum, spot) => sum + spot.quantity - spot.filled, 0)

  // Starter på det som venter — med mindre ingenting gjør det.
  const [filter, setFilter] = React.useState<Filter>(
    waitingCount > 0 ? 'waiting' : waitlistCount > 0 ? 'waitlist' : 'all',
  )

  if (allItems.length === 0) {
    return (
      <div className="space-y-3">
        {settings}
        <LineupCallout title={openSpots.length > 0 ? 'No applications yet' : 'Applications are closed'}>
          <p className="text-[13px] text-muted-foreground">
            {openSpots.length > 0
              ? 'Comedians apply for the show once. They show up here, and you pick their spot when you approve.'
              : 'Switch applications on, and comedians can apply for the show themselves. Their applications land here.'}
          </p>
        </LineupCallout>
      </div>
    )
  }

  const visible = allItems.filter((item) => matchesFilter(item, filter))
  const waitlist = visible.filter((item) => item.waitlist)
  const others = visible.filter((item) => !item.waitlist)
  const hiddenWaitlist = filter === 'waiting' ? waitlistCount : 0

  const filters: { key: Filter; label: string; count: number }[] = [
    { key: 'waiting', label: 'Waiting', count: waitingCount },
    // Bare når noen står der — ellers er det én knapp til å lese forbi.
    ...(waitlistCount > 0 || filter === 'waitlist'
      ? [{ key: 'waitlist' as const, label: 'Waitlist', count: waitlistCount }]
      : []),
    { key: 'handled', label: 'Handled', count: handledCount },
    { key: 'all', label: 'All', count: allItems.length },
  ]

  return (
    <div className="space-y-3">
      {settings}
      {/* ── Oppsummering og filter ─────────────────────────────── */}
      <div className={cn(spotCardClass, 'flex flex-wrap items-center gap-x-3 gap-y-2 py-2 pl-4 pr-3')}>
        <Inbox className="size-[18px] shrink-0 text-[var(--ev-accent-fill)]" aria-hidden />
        <span className="text-sm font-bold whitespace-nowrap">
          {waitingCount > 0
            ? `${waitingCount} waiting for an answer`
            : 'All caught up'}
        </span>
        <span className="text-[13px] whitespace-nowrap text-muted-foreground">
          {openSpots.length === 0
            ? 'No spots open'
            : view.isFull
              ? 'Line-up full'
              : `${seatsLeft} open ${seatsLeft === 1 ? 'spot' : 'spots'} left`}
        </span>
        {waitlistCount > 0 && (
          <span className="text-[13px] whitespace-nowrap text-muted-foreground">
            {waitlistCount} on the waitlist
          </span>
        )}
        {offersSent > 0 && (
          <span className="text-[13px] whitespace-nowrap text-muted-foreground">
            {offersSent} offer{offersSent === 1 ? '' : 's'} sent from applications
          </span>
        )}

        <div className="ml-auto flex items-center gap-2">
          <div className="flex items-center gap-0.5 rounded-4xl bg-muted p-[3px]" role="tablist" aria-label="Filter applications">
            {filters.map(({ key, label, count }) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={filter === key}
                onClick={() => setFilter(key)}
                className={cn(
                  'inline-flex h-[26px] cursor-pointer items-center gap-1.5 rounded-4xl px-3 text-[13px] font-medium transition-colors',
                  filter === key
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
                <span className={cn('tabular-nums', filter === key ? 'opacity-70' : 'opacity-60')}>{count}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {visible.length === 0 ? (
        <div className={cn(spotCardClass, 'flex flex-col items-center gap-1 px-6 py-12 text-center')}>
          <Check className="mb-1 size-6 text-[var(--ev-accent-fill)]" aria-hidden />
          <p className="text-sm font-semibold">
            {filter === 'waiting' ? 'Nothing waiting' : filter === 'waitlist' ? 'Nobody on the waitlist' : 'Nothing handled yet'}
          </p>
          <p className="text-[13px] text-muted-foreground">
            {filter === 'waiting'
              ? hiddenWaitlist > 0
                ? `The line-up is full. ${hiddenWaitlist} on the waitlist.`
                : 'Every application has an answer. New ones show up here.'
              : filter === 'waitlist'
                ? 'Comedians who apply when the line-up is full wait here in case someone drops out.'
                : 'Applications you approve or decline move here.'}
          </p>
          {hiddenWaitlist > 0 && (
            <button
              type="button"
              onClick={() => setFilter('waitlist')}
              className="mt-1 cursor-pointer text-[13px] text-muted-foreground underline underline-offset-[3px] hover:text-foreground"
            >
              See the waitlist
            </button>
          )}
        </div>
      ) : (
        <section className={cn(spotCardClass, 'overflow-hidden')} aria-label="Applications">
          {/* Faste komikere, gjester og nye, i hver sin bolk (ClickUp
              «Applications fane»). Rekkefølgen inne i bolken er som før. */}
          {GROUPS.map((group, index) => {
            const items = others.filter((item) => item.group === group.key)
            if (items.length === 0) return null
            const first = GROUPS.slice(0, index).every((earlier) => !others.some((item) => item.group === earlier.key))
            return (
              <div key={group.key} className={cn(!first && 'border-t')}>
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 bg-muted/50 px-4 py-2.5 sm:px-5">
                  <span className="text-[13px] font-semibold">{group.label} · {items.length}</span>
                  <span className="text-xs text-muted-foreground">{group.hint}</span>
                </div>
                <ul className="divide-y border-t">
                  {items.map((item) => (
                    <SubmissionRow key={item.id} showId={showId} item={item} freeSpots={freeSpots} />
                  ))}
                </ul>
              </div>
            )
          })}
          {waitlist.length > 0 && (
            <div className={cn(others.length > 0 && 'border-t')}>
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 bg-muted/50 px-4 py-2.5 sm:px-5">
                <span className="text-[13px] font-semibold">Waitlist · {waitlist.length}</span>
                <span className="text-xs text-muted-foreground">
                  In the order they applied. If someone drops out, you can approve them here.
                </span>
              </div>
              <ul className="divide-y border-t">
                {waitlist.map((item) => (
                  <SubmissionRow key={item.id} showId={showId} item={item} freeSpots={freeSpots} />
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </div>
  )
}

// ─── Én søknad ───────────────────────────────────────────────────────────────

function SubmissionRow({ showId, item, freeSpots }: { showId: string; item: SubmissionItem; freeSpots: SubmissionSpot[] }) {
  const router = useRouter()
  const [pending, startTransition] = React.useTransition()
  // Ventelisten får også knappene: «Decline» virker, «Approve» sier hvorfor ikke.
  const waiting = isOpen(item)
  const profileHref = artistProfileHref(item.artist.id, `/admin-app/shows/${showId}?tab=submissions`)

  function run(
    action: (fd: FormData) => Promise<unknown>,
    { success, failure }: { success: (result: unknown) => void; failure: string },
    extra: Record<string, string> = {},
  ) {
    const fd = new FormData()
    fd.set('submission_id', item.id)
    for (const [key, value] of Object.entries(extra)) fd.set(key, value)

    startTransition(async () => {
      try {
        const result = await action(fd)
        success(result)
        router.refresh()
      } catch (err: unknown) {
        toast.error((err as Error)?.message || failure)
      }
    })
  }

  function approve(spot: SubmissionSpot) {
    run(approveSubmissionAction, {
      failure: 'Could not approve the application',
      success: () =>
        toast.success(`Offer sent to ${item.artist.name}`, {
          description: `They get a booking offer for ${spot.roleName} to accept or decline.`,
        }),
    }, { show_requirement_id: spot.requirementId })
  }

  const blocker = item.blocker ?? (freeSpots.length === 0 ? 'No open spot has a free seat' : null)

  function decline() {
    run(declineSubmissionAction, {
      failure: 'Could not decline the application',
      success: () =>
        toast(`Declined ${item.artist.name}`, {
          action: { label: 'Undo', onClick: reopen },
        }),
    })
  }

  function reopen() {
    run(reopenSubmissionAction, {
      failure: 'Could not reopen the application',
      success: () => toast.success(`${item.artist.name} is back in Waiting`),
    })
  }

  const result = outcome(item)

  return (
    <li
      className={cn(
        'flex flex-col gap-3 px-4 py-4 transition-opacity sm:flex-row sm:items-start sm:gap-4 sm:px-5',
        pending && 'opacity-60',
      )}
    >
      <div className="min-w-0 flex-1">
        <Link href={profileHref} className="group flex min-w-0 items-start gap-3 rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
          <Avatar className="size-11">
            {item.artist.imageUrl && <AvatarImage src={item.artist.imageUrl} alt="" />}
            <AvatarFallback className="text-sm font-semibold">{initials(item.artist.name)}</AvatarFallback>
          </Avatar>

          <div className="min-w-0 flex-1 space-y-0.5 pt-0.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="truncate text-sm font-semibold underline-offset-[3px] group-hover:underline">
                {item.artist.name}
              </span>
              {item.artist.legalName && (
                <span className="truncate text-[13px] text-muted-foreground">{item.artist.legalName}</span>
              )}
              <ChevronRight
                className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
                aria-hidden
              />
            </div>

            <p className="text-[13px] text-muted-foreground">
              {[...item.artist.details, `Applied ${item.appliedLabel}`].join(' · ')}
            </p>

            {(item.source === 'invitation' || !item.onRoster || item.status === 'shortlisted') && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {item.status === 'shortlisted' && (
                  <span className="rounded-md bg-[var(--ev-accent-fill)]/10 px-1.5 py-0.5 text-[11px] font-medium text-foreground">
                    Shortlisted
                  </span>
                )}
                {item.source === 'invitation' && (
                  <span className="rounded-md bg-[var(--ev-accent-fill)]/10 px-1.5 py-0.5 text-[11px] font-medium text-foreground">
                    Invited
                  </span>
                )}
                {!item.onRoster && (
                  <span
                    className="rounded-md bg-background px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground ring-1 ring-border"
                    title="Approving adds this comedian to your club"
                  >
                    New to your club
                  </span>
                )}
              </div>
            )}
          </div>
        </Link>

        {item.message && (
          <blockquote className="mt-2.5 ml-14 rounded-xl bg-muted/60 px-3.5 py-2.5 text-[13px] leading-relaxed whitespace-pre-line text-foreground/90">
            {item.message}
          </blockquote>
        )}
      </div>

      <div className="flex shrink-0 flex-col items-stretch gap-1.5 pl-14 sm:items-end sm:pl-0">
        {waiting ? (
          <>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={decline}
                disabled={pending}
                className="flex-1 sm:flex-none"
              >
                <X data-icon="inline-start" />
                Decline
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="sm"
                    disabled={pending || Boolean(blocker)}
                    title={blocker ?? `Pick a spot for ${item.artist.name}`}
                    className="flex-1 sm:flex-none"
                  >
                    <Check data-icon="inline-start" />
                    Approve
                    <ChevronDown data-icon="inline-end" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-64">
                  <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                    Which spot? They get a booking offer for it.
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {freeSpots.map((spot) => (
                    <DropdownMenuItem key={spot.requirementId} onSelect={() => approve(spot)} className="gap-2.5">
                      <SpotNumber position={spot.position} />
                      <RoleIcon roleName={spot.roleName} className="size-4 shrink-0 text-[var(--ev-accent-fill)]" />
                      <span className="flex-1 truncate font-medium">{spot.roleName}</span>
                      <span className="text-xs whitespace-nowrap text-muted-foreground">
                        {spot.quantity > 1 ? `${spot.quantity - spot.filled} left · ` : ''}{spot.feeLabel}
                      </span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <p className="text-xs text-muted-foreground sm:text-right">
              {blocker ?? (item.onRoster ? 'Pick a spot — they get a booking offer' : 'Approving adds them and sends an offer')}
            </p>
          </>
        ) : (
          <div className="flex items-center gap-2 sm:flex-col sm:items-end sm:gap-1">
            <span className={cn(PILL_CLASS, result.className)}>{result.label}</span>
            {item.spotLabel && (
              <span className="text-xs whitespace-nowrap text-muted-foreground">{item.spotLabel}</span>
            )}
            <div className="flex items-center gap-2">
              {item.respondedLabel && (
                <span className="text-xs text-muted-foreground">{item.respondedLabel}</span>
              )}
              {item.status === 'declined' && (
                <button
                  type="button"
                  onClick={reopen}
                  disabled={pending}
                  className="cursor-pointer text-xs font-medium underline underline-offset-[3px] hover:text-foreground disabled:opacity-50"
                >
                  Undo
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </li>
  )
}
