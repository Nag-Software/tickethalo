'use client'

import * as React from 'react'
import { ChevronDown, ChevronUp, CircleHelp, GripVertical, Lock, LockOpen, Plus, RefreshCw, Search, Sparkles, TriangleAlert, Undo2, UserX, X } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { formatDuration } from '@/lib/spot-duration'
import { Avatar as UiAvatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { SkillLevelBadge } from '@/components/admin/artist-badges'
import { RoleIcon } from '@/components/admin/show-booking-card'
import { allocateBackups, allocateWave, BACKUP_LIST_SIZE, type AllocationSpot } from '@/lib/booking-rules'
import type {
  LineupQueue,
  LineupQueueSpot,
  PlanSkipReason,
  QueueComedian,
  QueueOfferState,
} from '@/lib/booking-engine'
import { skillRequirementLabel } from '@/lib/artist-score'
import { getLineupQueueAction, saveLineupQueueAction, startBookingAction } from '../actions'
import { LineupCallout } from './lineup-ui'

type LoadedQueue = Extract<LineupQueue, { ok: true }>
type Addable = QueueComedian & { removed: boolean }

const SKIP_TEXT: Record<PlanSkipReason, string> = {
  not_running: 'This show is not booking right now.',
  no_spots: 'Add at least one lineup spot first.',
  show_day: 'It is the day of the show. No offers go out today — book comedians directly.',
  no_candidates: 'No comedians on your list can be booked for this date.',
  load_failed: 'Could not load the line-up. Try again.',
}

const STATE_TEXT: Record<QueueOfferState, string> = {
  sent: 'Offer sent',
  accepted: 'Said yes',
  booked: 'Booked',
  declined: 'Said no',
  expired: 'No answer',
}

const STATE_CLASS: Record<QueueOfferState, string> = {
  sent: 'bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300',
  accepted: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
  booked: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
  declined: 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400',
  expired: 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400',
}

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']

function countWord(n: number) {
  return NUMBER_WORDS[n] ?? String(n)
}

function firstName(name: string) {
  return name.trim().split(/\s+/)[0] ?? name
}

/** «Fri 4 Dec» — samme korte form i overskriften og fristen. */
function shortDate(value: string) {
  const date = new Date(value.length === 10 ? `${value}T12:00:00` : value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Oslo' }).format(date)
}

/**
 * Grunnen til at komikeren står der hen står: når hen spilte her sist.
 *
 * Motoren sprer bookingene, så den som ikke har vært her på lenge, kommer
 * høyt. Uten den linjen ser rekkefølgen tilfeldig ut.
 */
function lastHereText(date: string | null, today: Date) {
  if (!date) return 'Never played here'
  const then = Date.parse(`${date}T12:00:00Z`)
  if (Number.isNaN(then)) return 'Played here before'
  const days = Math.round((today.getTime() - then) / (24 * 60 * 60 * 1000))
  if (days < 0) return `Also booked here ${shortDate(date)}`
  if (days === 0) return 'Played here today'
  if (days < 14) return `Last here ${days} day${days === 1 ? '' : 's'} ago`
  if (days < 70) return `Last here ${Math.round(days / 7)} weeks ago`
  const months = Math.round(days / 30)
  return `Last here ${months} month${months === 1 ? '' : 's'} ago`
}

type Props = {
  showId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Utkast: «Start booking». Show i gang: «Save order». */
  mode: 'start' | 'review'
  canStartBooking?: boolean
  bookingBlockers?: string[]
  /**
   * Bare disse plassene startes — kortet for resten av plassene på et show
   * i booking. Utelatt = alle (utkast).
   */
  spotIds?: string[]
}

/**
 * «Review your line-up»: køen per plass, før og etter at bookingen starter.
 *
 * Bookerne ville se hvem den automatiske bookeren skriver til, og bestemme
 * rekkefølgen selv. Hver plass har en kø: de øverste får tilbud når
 * bookingen starter, de neste bare om ingen sier ja. Motoren følger køen i
 * hver bølge — se `spotOrder` i lib/booking-rules.ts.
 *
 * Hvem som faktisk får tilbud nå, regnes med `allocateWave`, den samme
 * funksjonen motoren bruker. Står noen først i to køer, viser raden hvilken
 * plass som får hen.
 */
export function LineupQueueDialog({ showId, open, onOpenChange, mode, canStartBooking = true, bookingBlockers = [], spotIds }: Props) {
  const spotIdsKey = spotIds?.join(',') ?? ''
  const router = useRouter()
  const [data, setData] = React.useState<LoadedQueue | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const [queues, setQueues] = React.useState<Record<string, QueueComedian[]>>({})
  const [addable, setAddable] = React.useState<Record<string, Addable[]>>({})
  // «Remove from show»: borte fra alle plassene. Angres fra linja nederst.
  const [excluded, setExcluded] = React.useState<QueueComedian[]>([])
  // Låst eller ikke, slik bookeren har satt det i dialogen.
  const [locks, setLocks] = React.useState<Record<string, boolean>>({})
  // Komikere bookeren selv har lagt til på en plass: de står der.
  const [pinned, setPinned] = React.useState<Map<string, string>>(new Map())
  const [isLoading, startLoading] = React.useTransition()
  const [isSaving, startSaving] = React.useTransition()

  const load = React.useCallback(() => {
    startLoading(async () => {
      try {
        const result = await getLineupQueueAction(showId, spotIdsKey ? spotIdsKey.split(',') : undefined)
        if (!result.ok) {
          setData(null)
          setError(SKIP_TEXT[result.reason])
          return
        }
        setError(null)
        setData(result)
        setQueues(Object.fromEntries(result.spots.map((spot) => [spot.requirementId, spot.queue])))
        setAddable(Object.fromEntries(result.spots.map((spot) => [spot.requirementId, spot.addable])))
        setExcluded(result.excluded)
        setLocks(Object.fromEntries(result.spots.map((spot) => [spot.requirementId, spot.locked])))
        setPinned(new Map())
        setSelectedId((current) =>
          current && result.spots.some((spot) => spot.requirementId === current)
            ? current
            : result.spots.find((spot) => !spot.note)?.requirementId ?? result.spots[0]?.requirementId ?? null,
        )
      } catch (err: unknown) {
        setError((err as Error)?.message ?? 'Could not load the line-up')
      }
    })
  }, [showId, spotIdsKey])

  React.useEffect(() => {
    if (open) load()
  }, [open, load])

  const excludedIds = React.useMemo(() => new Set(excluded.map((row) => row.artistId)), [excluded])

  // Køen slik den vises: uten dem som er tatt av showet.
  const visibleQueues = React.useMemo(
    () => Object.fromEntries(Object.entries(queues).map(([id, rows]) => [id, rows.filter((row) => !excludedIds.has(row.artistId))])),
    [queues, excludedIds],
  )

  // Plassene som lagres: ikke ferdige, og ikke låst. Låses en plass i
  // dialogen, går ingen tilbud ut der.
  const savedSpots = React.useMemo(
    () => (data?.spots ?? []).filter((spot) => !spot.note && spot.nowCount + spot.tomorrowCount + spot.slotsNeeded > 0),
    [data],
  )
  const activeSpots = React.useMemo(
    () => savedSpots.filter((spot) => !locks[spot.requirementId]),
    [savedSpots, locks],
  )

  // Samme fordeling som motoren: hvem som får tilbud nå, og på hvilken plass.
  const allocation = React.useMemo(() => {
    const spots: AllocationSpot[] = activeSpots
      .filter((spot) => spot.nowCount > 0)
      .map((spot) => ({
        requirementId: spot.requirementId,
        lineupPosition: spot.position,
        slotsNeeded: spot.slotsNeeded,
        maxNewOffers: spot.nowCount,
        candidateCount: (visibleQueues[spot.requirementId]?.length ?? 0)
          + (addable[spot.requirementId] ?? []).filter((row) => !row.removed && !excludedIds.has(row.artistId)).length,
        order: (visibleQueues[spot.requirementId] ?? []).map((row) => row.artistId),
      }))
    return allocateWave(spots)
  }, [activeSpots, visibleQueues, addable, excludedIds])

  // Reservene: høyst fem per plass, og hver komiker på én plass. Se `allocateBackups`.
  // Også pausede plasser: køen der kan ordnes før «Auto-book new».
  const backupSpots = React.useMemo(
    () => (data?.spots ?? []).filter((spot) => (!spot.note || spot.note === 'paused') && !locks[spot.requirementId]),
    [data, locks],
  )
  const backups = React.useMemo(() => allocateBackups(
    backupSpots.map((spot) => ({
      requirementId: spot.requirementId,
      lineupPosition: spot.position,
      candidateCount: visibleQueues[spot.requirementId]?.length ?? 0,
      order: (visibleQueues[spot.requirementId] ?? []).map((row) => row.artistId),
    })),
    new Set(allocation.map((row) => row.artistId)),
    { pinned },
  ), [backupSpots, visibleQueues, allocation, pinned])

  const offeredFor = React.useMemo(() => {
    const map = new Map<string, string>()
    for (const row of allocation) map.set(row.artistId, row.requirementId)
    return map
  }, [allocation])

  const spotById = React.useMemo(
    () => new Map((data?.spots ?? []).map((spot) => [spot.requirementId, spot])),
    [data],
  )

  const selected = selectedId ? spotById.get(selectedId) ?? null : null
  const offersNow = allocation.length
  const spotsNow = new Set(allocation.map((row) => row.requirementId)).size

  function move(requirementId: string, from: number, to: number) {
    setQueues((prev) => {
      const list = [...(prev[requirementId] ?? [])]
      if (to < 0 || to >= list.length || from === to) return prev
      const [item] = list.splice(from, 1)
      list.splice(to, 0, item)
      return { ...prev, [requirementId]: list }
    })
  }

  /** «Remove from spot»: ut av denne plassens kø. Kan fortsatt spørres om en annen plass. */
  function remove(requirementId: string, artistId: string) {
    const row = queues[requirementId]?.find((item) => item.artistId === artistId)
    if (!row) return
    setQueues((prev) => ({ ...prev, [requirementId]: (prev[requirementId] ?? []).filter((item) => item.artistId !== artistId) }))
    setAddable((prev) => ({ ...prev, [requirementId]: [{ ...row, removed: true }, ...(prev[requirementId] ?? [])] }))
    setPinned((prev) => {
      if (prev.get(artistId) !== requirementId) return prev
      const next = new Map(prev)
      next.delete(artistId)
      return next
    })
  }

  /** «Remove from show»: borte fra alle plassene, og motoren spør hen aldri om showet. */
  function removeFromShow(row: QueueComedian) {
    setExcluded((prev) => prev.some((item) => item.artistId === row.artistId) ? prev : [...prev, row])
    setPinned((prev) => {
      if (!prev.has(row.artistId)) return prev
      const next = new Map(prev)
      next.delete(row.artistId)
      return next
    })
  }

  function restoreToShow(artistId: string) {
    setExcluded((prev) => prev.filter((row) => row.artistId !== artistId))
  }

  /**
   * Legger en komiker til på plassen. Hen havner rett under dem som får
   * tilbud nå, og blir stående på denne plassen (`pinned`).
   */
  function add(requirementId: string, artistId: string) {
    const nowIds = allocation.filter((row) => row.requirementId === requirementId).map((row) => row.artistId)
    const list = queues[requirementId] ?? []
    const existing = list.find((item) => item.artistId === artistId)
    const fromAddable = addable[requirementId]?.find((item) => item.artistId === artistId)
    const row: QueueComedian | undefined = existing ?? (fromAddable && {
      artistId: fromAddable.artistId,
      name: fromAddable.name,
      initials: fromAddable.initials,
      imageUrl: fromAddable.imageUrl,
      skillLevel: fromAddable.skillLevel,
      lastClubBookingDate: fromAddable.lastClubBookingDate,
      applied: fromAddable.applied,
    })
    if (!row) return

    setAddable((prev) => ({ ...prev, [requirementId]: (prev[requirementId] ?? []).filter((item) => item.artistId !== artistId) }))
    setQueues((prev) => {
      const rest = (prev[requirementId] ?? []).filter((item) => item.artistId !== artistId)
      const lastNow = rest.reduce((last, item, index) => nowIds.includes(item.artistId) ? index : last, -1)
      return { ...prev, [requirementId]: [...rest.slice(0, lastNow + 1), row, ...rest.slice(lastNow + 1)] }
    })
    setPinned((prev) => new Map(prev).set(artistId, requirementId))
  }

  function toggleLock(requirementId: string) {
    setLocks((prev) => ({ ...prev, [requirementId]: !prev[requirementId] }))
  }

  function queuesPayload() {
    return JSON.stringify(Object.fromEntries(activeSpots.map((spot) => [spot.requirementId, {
      order: (queues[spot.requirementId] ?? []).map((row) => row.artistId),
      removed: (addable[spot.requirementId] ?? []).filter((row) => row.removed).map((row) => row.artistId),
    }])))
  }

  function choicesPayload() {
    const before = new Set((data?.excluded ?? []).map((row) => row.artistId))
    return JSON.stringify({
      excluded: [...excludedIds].filter((id) => !before.has(id)),
      restored: [...before].filter((id) => !excludedIds.has(id)),
      locks: Object.fromEntries((data?.spots ?? [])
        .filter((spot) => Boolean(locks[spot.requirementId]) !== spot.locked)
        .map((spot) => [spot.requirementId, Boolean(locks[spot.requirementId])])),
    })
  }

  function submit() {
    const fd = new FormData()
    fd.set('show_id', showId)
    fd.set('queues', queuesPayload())
    fd.set('choices', choicesPayload())
    if (spotIdsKey) fd.set('spot_ids', spotIdsKey)
    const sent = offersNow

    startSaving(async () => {
      try {
        if (mode === 'start') {
          await startBookingAction(fd)
          const what = spotIdsKey ? 'Auto-booking started on the remaining spots' : 'Booking started'
          toast.success(`${what}! ${sent} offer${sent === 1 ? '' : 's'} sent.`)
        } else {
          await saveLineupQueueAction(fd)
          toast.success('Queue saved. Offers follow the new order.')
        }
        onOpenChange(false)
        router.refresh()
      } catch (err: unknown) {
        toast.error((err as Error)?.message ?? 'Could not save the queue')
      }
    })
  }

  const busy = isLoading || isSaving
  const today = React.useMemo(() => new Date(), [])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[92dvh] max-w-4xl flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl"
      >
        {/* ── Header ── */}
        <div className="flex items-start gap-3 border-b px-4 py-3.5 sm:px-5">
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-base font-bold">Review your line-up</DialogTitle>
            <DialogDescription className="mt-0.5 truncate text-xs text-muted-foreground">
              {data
                ? [shortDate(data.show.date), data.show.venue].filter(Boolean).join(' · ')
                : 'Loading the queue…'}
            </DialogDescription>
          </div>
          <QueueHelp rush={data?.rush ?? false} started={data?.show.started ?? false} />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={load}
            disabled={busy}
            aria-label="Suggest again"
            title="Suggest again — discards your changes"
          >
            <RefreshCw className={cn('size-4', isLoading && 'animate-spin')} />
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" onClick={() => onOpenChange(false)} aria-label="Close">
            <X className="size-4" />
          </Button>
        </div>

        {/* ── Body ── */}
        {error ? (
          <p className="px-5 py-10 text-center text-sm text-muted-foreground">{error}</p>
        ) : !data ? (
          <div className="space-y-2 px-5 py-6">
            {[0, 1, 2, 3].map((i) => <div key={i} className="h-12 animate-pulse rounded-xl bg-muted/50" />)}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col sm:grid sm:grid-cols-[13.5rem_minmax(0,1fr)]">
            {/* Plassene: liste på desktop, vannrett velger på mobil. */}
            <nav
              aria-label="Lineup spots"
              className="flex shrink-0 gap-1.5 overflow-x-auto border-b px-3 py-2.5 sm:flex-col sm:overflow-y-auto sm:border-b-0 sm:border-r sm:px-2.5 sm:py-3"
            >
              {data.spots.map((spot) => {
                const first = firstInLine(spot, visibleQueues[spot.requirementId] ?? [], offeredFor)
                const isSelected = spot.requirementId === selectedId
                return (
                  <button
                    key={spot.requirementId}
                    type="button"
                    onClick={() => setSelectedId(spot.requirementId)}
                    aria-current={isSelected ? 'true' : undefined}
                    className={cn(
                      'flex min-w-36 shrink-0 items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors sm:min-w-0',
                      isSelected ? 'bg-muted text-foreground ring-1 ring-border' : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground',
                    )}
                  >
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[var(--ev-accent-fill)]/10 text-[11px] font-bold text-[var(--ev-accent-fill)]">
                      {spot.position}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">{spot.roleName}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {locks[spot.requirementId]
                            ? 'Locked'
                            : spot.note === 'paused'
                            ? 'Paused'
                            : spot.note === 'filled'
                            ? 'Filled'
                            : spot.note === 'not_started'
                            ? 'Not started'
                            : first ? `${firstName(first)} first` : 'No one in the queue'}
                      </span>
                    </span>
                  </button>
                )
              })}
            </nav>

            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
              {selected && (
                <SpotQueue
                  spot={selected}
                  rows={queues[selected.requirementId] ?? []}
                  addable={(addable[selected.requirementId] ?? []).filter((row) => !excludedIds.has(row.artistId))}
                  excludedIds={excludedIds}
                  offeredFor={offeredFor}
                  backups={backups.get(selected.requirementId) ?? []}
                  locked={Boolean(locks[selected.requirementId])}
                  canLock={savedSpots.some((spot) => spot.requirementId === selected.requirementId)}
                  rush={data.rush}
                  started={data.show.started}
                  today={today}
                  disabled={busy}
                  onMove={(from, to) => move(selected.requirementId, from, to)}
                  onRemove={(artistId) => remove(selected.requirementId, artistId)}
                  onRemoveFromShow={removeFromShow}
                  onAdd={(artistId) => add(selected.requirementId, artistId)}
                  onToggleLock={() => toggleLock(selected.requirementId)}
                />
              )}
            </div>
          </div>
        )}

        {/* ── Tatt av showet ── */}
        {excluded.length > 0 && (
          <RemovedFromShow rows={excluded} disabled={busy} onRestore={restoreToShow} />
        )}

        {/* ── Footer ── */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t px-4 py-3 sm:px-5">
          <div className="min-w-0 basis-full text-xs text-muted-foreground sm:flex-1 sm:basis-auto">
            {mode === 'start' && !canStartBooking ? (
              <span className="font-medium text-amber-700 dark:text-amber-400">{bookingBlockers[0] ?? 'Fix the lineup spots first'}</span>
            ) : data ? (
              <>
                <span className="font-semibold text-foreground">{offersNow} offer{offersNow === 1 ? '' : 's'}</span>
                {` to ${offersNow === 1 ? 'one comedian' : `${countWord(offersNow)} different comedians`} · ${spotsNow} spot${spotsNow === 1 ? '' : 's'}`}
              </>
            ) : null}
          </div>
          <Button type="button" variant="ghost" className="ml-auto sm:ml-0" onClick={() => onOpenChange(false)} disabled={isSaving}>
            Cancel
          </Button>
          <Button
            type="button"
            className="rounded-xl px-5"
            onClick={submit}
            disabled={busy || !data || (mode === 'start' && !canStartBooking)}
          >
            {isSaving ? (mode === 'start' ? 'Starting…' : 'Saving…') : mode === 'start' ? 'Start booking →' : 'Save order'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Forklaringen bak (?) i hodet.
 *
 * Hjelpeteksten på hver plass ble for mye å lese hver gang. Køen sier selv
 * hvem som spørres og hvem som hoppes over; hvordan det virker, står her,
 * ett klikk unna. Garantien om én plass per komiker står ikke her, men
 * framme i båndet øverst — den skal ses uten å lete.
 */
function QueueHelp({ rush, started }: { rush: boolean; started: boolean }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="gap-1.5 text-muted-foreground">
          <CircleHelp className="size-4" />
          Help
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 gap-3 text-sm leading-relaxed">
        <div className="flex gap-2.5">
          <GripVertical className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <div>
            <p className="font-semibold">Who gets asked first</p>
            <p className="text-muted-foreground">
              {rush
                ? `Drag to set the order. The line-up deadline is close, so the top of each queue gets offers at once when you ${started ? 'save' : 'start'}.`
                : `Drag to set the order. The top of each queue gets offers when you ${started ? 'save' : 'start'}. If none of them accept, the next ones get an offer the next morning, until the spot is filled. No one gets offers for two spots on the same show.`}
            </p>
          </div>
        </div>
        {/* De to fjern-knappene ser like ut i størrelse, men gjør svært
            forskjellige ting. Her står forskjellen i klartekst. */}
        <div className="flex gap-2.5">
          <X className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <div>
            <p className="font-semibold">Remove from this spot</p>
            <p className="text-muted-foreground">
              Takes the comedian out of this spot&apos;s queue only. They can still be asked for the other spots on the show, and you can add them back with Add comedian.
            </p>
          </div>
        </div>
        <div className="flex gap-2.5">
          <UserX className="mt-0.5 size-4 shrink-0 text-red-600 dark:text-red-400" aria-hidden />
          <div>
            <p className="font-semibold">Remove from the show</p>
            <p className="text-muted-foreground">
              Takes the comedian off every spot. The auto-booker never offers them this show. Restore them from the red line at the bottom before you {started ? 'save' : 'start'}.
            </p>
          </div>
        </div>
        <div className="flex gap-2.5">
          <Lock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <div>
            <p className="font-semibold">Lock spot</p>
            <p className="text-muted-foreground">
              The auto-booker sends no offers on a locked spot. Choose the comedian yourself in the line-up.
            </p>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** Den som spørres først på plassen: den som får tilbudet nå, ellers toppen av køen. */
function firstInLine(spot: LineupQueueSpot, rows: QueueComedian[], offeredFor: ReadonlyMap<string, string>) {
  const offered = rows.find((row) => offeredFor.get(row.artistId) === spot.requirementId)
  const waiting = rows.find((row) => !offeredFor.has(row.artistId))
  return (offered ?? waiting ?? null)?.name ?? null
}

type Group = 'now' | 'backup'

function groupText(group: Group, started: boolean, rush: boolean, plain: boolean) {
  if (group === 'now') {
    return started
      ? 'These comedians get an offer when you save. The first to accept is booked.'
      : 'These comedians get an offer. The first to accept is booked.'
  }
  if (plain) return 'Asked in this order'
  return rush
    ? 'If someone says no, these are asked next.'
    : 'If none of the above accept by tomorrow, these are asked next.'
}

function SpotQueue({
  spot,
  rows,
  addable,
  excludedIds,
  offeredFor,
  backups,
  locked,
  canLock,
  rush,
  started,
  today,
  disabled,
  onMove,
  onRemove,
  onRemoveFromShow,
  onAdd,
  onToggleLock,
}: {
  spot: LineupQueueSpot
  /** Hele køen på plassen, også dem som ikke vises. */
  rows: QueueComedian[]
  addable: Addable[]
  excludedIds: ReadonlySet<string>
  offeredFor: ReadonlyMap<string, string>
  /** Reservene på plassen, i køens rekkefølge. Se `allocateBackups`. */
  backups: readonly string[]
  locked: boolean
  /** Plassen er med i det som lagres, så låsen kan endres her. */
  canLock: boolean
  rush: boolean
  started: boolean
  today: Date
  disabled: boolean
  onMove: (from: number, to: number) => void
  onRemove: (artistId: string) => void
  onRemoveFromShow: (row: QueueComedian) => void
  onAdd: (artistId: string) => void
  onToggleLock: () => void
}) {
  const [dragIndex, setDragIndex] = React.useState<number | null>(null)
  const [dropIndex, setDropIndex] = React.useState<number | null>(null)
  const [adding, setAdding] = React.useState(false)
  const [search, setSearch] = React.useState('')

  // 1 slipper alle inn, så her står det rett ut.
  const criterion = spot.minSkillLevel && spot.minSkillLevel > 1 ? `Min. skill ${skillRequirementLabel(spot.minSkillLevel)}` : 'Any skill level'
  // En pauset plass kan ordnes før bookeren velger «Auto-book new» — det er
  // nettopp da køen betyr noe.
  // En plass som ikke er startet, er ikke med i det som lagres (`activeSpots`),
  // så den kan ikke ordnes her — det gjøres når den startes fra kortet.
  const editable = (!spot.note || spot.note === 'paused') && !locked

  // To lister (Tom, ClickUp «Auto-booking»): de som får tilbud nå, og høyst
  // fem reserver. En komiker står bare på én plass sin liste — den som får
  // tilbud et annet sted, eller er reserve der, vises ikke her.
  //
  // Uten tilbud nå (pauset plass, eller plassen har nådd taket) lover vi
  // ingenting om hvem som spørres når: lista er bare køens rekkefølge.
  // Det samme når plassen har nådd taket: ingen ny runde i morgen.
  const plain = spot.nowCount === 0 || (!rush && spot.tomorrowCount === 0)
  const backupSet = new Set(backups)
  const items: Array<{ row: QueueComedian; index: number; group: Group }> = []
  rows.forEach((row, index) => {
    if (excludedIds.has(row.artistId)) return
    if (offeredFor.get(row.artistId) === spot.requirementId) items.push({ row, index, group: 'now' })
    else if (backupSet.has(row.artistId)) items.push({ row, index, group: 'backup' })
  })
  items.sort((a, b) => (a.group === b.group ? a.index - b.index : a.group === 'now' ? -1 : 1))
  const backupCount = items.filter((item) => item.group === 'backup').length
  const shownIds = new Set(items.map((item) => item.row.artistId))

  // «Add comedian»: alle som passer plassen og ikke står i lista over —
  // lenger ned i køen, tatt ut av plassen, eller langt bak. Den som får
  // tilbud på en annen plass nå, kan ikke legges til her.
  const candidates: Array<QueueComedian & { removed: boolean }> = [
    ...rows
      .filter((row) => !shownIds.has(row.artistId) && !excludedIds.has(row.artistId) && !offeredFor.has(row.artistId))
      .map((row) => ({ ...row, removed: false })),
    ...addable.filter((row) => !offeredFor.has(row.artistId)),
  ]
  const query = search.trim().toLowerCase()
  const matches = query ? candidates.filter((row) => row.name.toLowerCase().includes(query)) : candidates

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-2 text-base font-bold">
            <RoleIcon roleName={spot.roleName} className="size-[18px] shrink-0 text-[var(--ev-accent-fill)]" />
            <span className="truncate">#{spot.position} {spot.roleName}</span>
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {[criterion, formatDuration(spot.durationMinutes), `${spot.matchCount} match`].filter(Boolean).join(' · ')}
          </p>
        </div>
        {canLock && (
          <Button
            type="button"
            variant={locked ? 'secondary' : 'outline'}
            size="sm"
            className="shrink-0 rounded-lg"
            onClick={onToggleLock}
            disabled={disabled}
            aria-pressed={locked}
            title={locked ? 'Let the auto-booker fill this spot again' : 'The auto-booker will not fill this spot'}
          >
            {locked ? <Lock data-icon="inline-start" /> : <LockOpen data-icon="inline-start" />}
            {locked ? 'Locked' : 'Lock spot'}
          </Button>
        )}
      </div>

      {locked ? (
        <p className="rounded-xl bg-muted/40 px-3 py-3 text-sm text-muted-foreground">
          This spot is locked. The auto-booker sends no offers here. Choose a comedian yourself in the line-up.
        </p>
      ) : spot.note === 'paused' ? (
        <p className="rounded-xl bg-muted/40 px-3 py-3 text-sm text-muted-foreground">
          A comedian was removed from this spot. No offers go out until you choose yourself or pick Auto-book new in the line-up.
        </p>
      ) : spot.note === 'not_started' ? (
        <p className="rounded-xl bg-muted/40 px-3 py-3 text-sm text-muted-foreground">
          Auto-booking has not started on this spot, so no offers go out. Start it from Fill the remaining spots in the line-up.
        </p>
      ) : spot.note === 'filled' ? (
        <p className="rounded-xl bg-muted/40 px-3 py-3 text-sm text-muted-foreground">
          This spot is filled, or every seat has an offer waiting for an answer.
        </p>
      ) : null}

      {spot.asked.length > 0 && (
        <ul className="space-y-1.5" aria-label="Already asked">
          {spot.asked.map((row) => (
            <li key={row.artistId} className="flex items-center gap-2.5 rounded-xl border border-dashed px-2.5 py-2 opacity-80">
              <Avatar comedian={row} />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{row.name}</span>
              <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium', STATE_CLASS[row.state])}>
                {STATE_TEXT[row.state]}
              </span>
            </li>
          ))}
        </ul>
      )}

      {editable && (
        <ol className="space-y-1.5" aria-label={`Queue for ${spot.roleName}`}>
          {items.map(({ row, index, group }, place) => {
            const heading = place === 0 || items[place - 1]?.group !== group ? group : null
            // Opp/ned bytter med naboen i lista som vises.
            const before = items[place - 1]?.index
            const after = items[place + 1]?.index
            return (
              <React.Fragment key={row.artistId}>
                {heading && (
                  <li aria-hidden className={cn('pt-1.5 text-[13px] text-muted-foreground', heading === 'now' && 'font-medium text-foreground')}>
                    {groupText(heading, started, rush, plain)}
                  </li>
                )}
                <li
                  draggable={!disabled}
                  onDragStart={(event) => {
                    setDragIndex(index)
                    event.dataTransfer.effectAllowed = 'move'
                  }}
                  onDragOver={(event) => {
                    if (dragIndex == null) return
                    event.preventDefault()
                    setDropIndex(index)
                  }}
                  onDrop={(event) => {
                    event.preventDefault()
                    if (dragIndex != null) onMove(dragIndex, index)
                    setDragIndex(null)
                    setDropIndex(null)
                  }}
                  onDragEnd={() => {
                    setDragIndex(null)
                    setDropIndex(null)
                  }}
                  className={cn(
                    'flex items-center gap-2 rounded-xl border bg-background px-1.5 py-1.5 transition-colors sm:gap-2.5 sm:px-2',
                    // Gråtonet: de spørres bare om ingen over sier ja.
                    group === 'backup' && !plain && 'opacity-60 hover:opacity-100 focus-within:opacity-100',
                    dragIndex === index && 'opacity-50',
                    dropIndex === index && dragIndex !== index && 'border-[var(--ev-accent-fill)]',
                  )}
                >
                  <GripVertical className="hidden size-4 shrink-0 cursor-grab text-muted-foreground/60 active:cursor-grabbing sm:block" aria-hidden />
                  {/* Nummeret viker for bildet på mobil: rekkefølgen ses uansett,
                      ansiktet er det bookeren kjenner igjen. */}
                  <span className="hidden w-5 shrink-0 text-center text-xs font-semibold tabular-nums text-muted-foreground sm:block">{place + 1}</span>
                  <Avatar comedian={row} />
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-sm font-medium" title={row.name}>{row.name}</span>
                      <span className="shrink-0"><SkillLevelBadge level={row.skillLevel} compact /></span>
                      {row.applied && (
                        <span className="shrink-0 rounded-full bg-[var(--ev-accent-fill)]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ev-accent-fill)]">
                          Applied
                        </span>
                      )}
                    </div>
                    {/* Brytes på mobil i stedet for å kuttes: det er grunnen til
                        at raden står der, og den må kunne leses. */}
                    <p className="text-[11px] leading-snug text-muted-foreground sm:truncate">
                      {lastHereText(row.lastClubBookingDate, today)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center">
                    <IconButton label={`Move ${row.name} up`} onClick={() => before != null && onMove(index, before)} disabled={disabled || before == null}>
                      <ChevronUp className="size-4" />
                    </IconButton>
                    <IconButton label={`Move ${row.name} down`} onClick={() => after != null && onMove(index, after)} disabled={disabled || after == null}>
                      <ChevronDown className="size-4" />
                    </IconButton>
                    <IconButton label={`Remove ${row.name} from this spot`} onClick={() => onRemove(row.artistId)} disabled={disabled}>
                      <X className="size-4" />
                    </IconButton>
                    {/* Skilt fra de andre med vilje: denne tar komikeren av
                        hele showet, ikke bare av plassen. */}
                    <span aria-hidden className="mx-0.5 h-5 w-px bg-border sm:mx-1" />
                    <IconButton
                      label={`Remove ${row.name} from the show`}
                      tone="danger"
                      onClick={() => onRemoveFromShow(row)}
                      disabled={disabled}
                    >
                      <UserX className="size-4" />
                    </IconButton>
                  </div>
                </li>
              </React.Fragment>
            )
          })}
          {items.length > 0 && backupCount < BACKUP_LIST_SIZE && (
            <li className="px-1 pt-1 text-xs text-muted-foreground">
              {backupCount === 0
                ? 'No more comedians match the criteria for this spot.'
                : `Only ${backupCount} more comedian${backupCount === 1 ? '' : 's'} match${backupCount === 1 ? 'es' : ''} the criteria for this spot.`}
            </li>
          )}
          {items.length === 0 && (
            <li className="rounded-xl bg-muted/40 px-3 py-3 text-sm text-muted-foreground">
              No one on your list can take this spot that evening.
            </li>
          )}
        </ol>
      )}

      {editable && candidates.length > 0 && (
        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setAdding((value) => !value)
              setSearch('')
            }}
            disabled={disabled}
          >
            <Plus data-icon="inline-start" />
            Add comedian
          </Button>
          {adding && (
            <div className="mt-1.5 rounded-xl border p-1.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input
                  autoFocus
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search by name"
                  aria-label="Search comedians by name"
                  className="h-9 pl-8"
                />
              </div>
              <ul className="mt-1.5 max-h-56 space-y-1 overflow-y-auto">
                {matches.map((row) => (
                  <li key={row.artistId}>
                    <button
                      type="button"
                      onClick={() => {
                        onAdd(row.artistId)
                        setAdding(false)
                        setSearch('')
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-muted"
                    >
                      <Avatar comedian={row} />
                      <span className="min-w-0 flex-1 truncate text-sm">{row.name}</span>
                      {row.removed && <span className="shrink-0 text-[11px] text-muted-foreground">Removed from spot</span>}
                      <SkillLevelBadge level={row.skillLevel} compact />
                    </button>
                  </li>
                ))}
                {matches.length === 0 && (
                  <li className="px-2 py-2 text-xs text-muted-foreground">No one with that name matches this spot.</li>
                )}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Linja nederst med dem som er tatt av showet. Ett klikk tar dem inn igjen.
 * Lagres først når bookeren trykker Start booking eller Save order.
 */
function RemovedFromShow({ rows, disabled, onRestore }: { rows: QueueComedian[]; disabled: boolean; onRestore: (artistId: string) => void }) {
  return (
    <div className="flex items-center gap-2 border-t bg-red-50/60 px-4 py-2 text-xs text-red-800 sm:px-5 dark:bg-red-950/20 dark:text-red-300">
      <UserX className="size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        Removed from this show: {rows.map((row) => row.name).join(', ')}
      </span>
      <Popover>
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" size="sm" className="h-7 shrink-0 text-red-800 hover:bg-red-100 dark:text-red-300" disabled={disabled}>
            Undo…
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-72 p-1.5">
          <ul className="space-y-1">
            {rows.map((row) => (
              <li key={row.artistId} className="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
                <Avatar comedian={row} />
                <span className="min-w-0 flex-1 truncate text-sm">{row.name}</span>
                <Button type="button" variant="outline" size="sm" className="h-7" onClick={() => onRestore(row.artistId)}>
                  <Undo2 data-icon="inline-start" />
                  Restore
                </Button>
              </li>
            ))}
          </ul>
        </PopoverContent>
      </Popover>
    </div>
  )
}

/** Profilbildet, med initialene bare til bildet har lastet eller om det mangler. */
function Avatar({ comedian }: { comedian: Pick<QueueComedian, 'name' | 'initials' | 'imageUrl'> }) {
  return (
    <UiAvatar className="size-9 shrink-0 sm:size-10">
      {comedian.imageUrl && <AvatarImage src={comedian.imageUrl} alt="" className="object-cover" />}
      <AvatarFallback className="text-[11px] font-semibold">{comedian.initials}</AvatarFallback>
    </UiAvatar>
  )
}

function IconButton({
  label,
  onClick,
  disabled,
  tone = 'default',
  children,
}: {
  label: string
  onClick: () => void
  disabled?: boolean
  tone?: 'default' | 'danger'
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={cn(
        'flex size-7 items-center justify-center rounded-lg transition-colors sm:size-8 disabled:opacity-30 disabled:hover:bg-transparent',
        tone === 'danger'
          ? 'text-red-600 hover:bg-red-50 hover:text-red-700 dark:text-red-400 dark:hover:bg-red-950/40'
          : 'text-muted-foreground hover:bg-muted hover:text-foreground',
      )}
    >
      {children}
    </button>
  )
}

/** Teksten fra ClickUp 869fgj8ph, med grammatikken rettet. */
const EXPLANATION =
  'The algorithm suggests a line-up based on your criteria, comedians availability and when they have performed at your club last. It aims to provide your audience with a varied line-up.'

/**
 * Start booking-kortet.
 *
 * «Suggest line-up now» åpner køen; Start booking uten den lar motoren velge
 * selv, som før.
 *
 * `remaining` er samme kort på et show som alt er i booking, men der
 * automatikken ikke er startet på alle plassene — typisk etter at bookeren
 * har sendt ett tilbud for hånd. Da gjelder forslaget bare resten; det
 * manuelle tilbudet og plassene som er startet, røres ikke.
 */
export function StartBookingCard({
  showId,
  canStartBooking,
  bookingBlockers,
  remaining,
  spotIds,
}: {
  showId: string
  canStartBooking: boolean
  bookingBlockers: string[]
  /** Antall plasser forslaget gjelder når showet alt er i booking. */
  remaining?: number
  /** Plassene som startes. Utelatt = alle (utkast). */
  spotIds?: string[]
}) {
  const [open, setOpen] = React.useState(false)

  return (
    <LineupCallout
      title={remaining
        ? `Fill the remaining ${remaining === 1 ? 'spot' : `${remaining} spots`} automatically?`
        : 'Ready to start booking?'}
    >
      <p className="text-sm text-muted-foreground">
        {remaining
          ? 'The spots you have already filled or offered stay as they are. '
          : ''}
        {EXPLANATION}
      </p>
      {!canStartBooking && (
        <ul className="space-y-0.5 pt-1">
          {bookingBlockers.map((reason) => (
            <li key={reason} className="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
              <TriangleAlert className="size-3 shrink-0" />
              {reason}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-2.5">
        {/* «Start booking without a suggestion» er borte (Tom, ClickUp
            «Line Up fane»): forslaget er veien inn, så bookeren alltid ser
            hvem som får tilbud. */}
        <Button type="button" className="rounded-xl px-5" onClick={() => setOpen(true)}>
          <Sparkles data-icon="inline-start" />
          Suggest line-up now
        </Button>
      </div>
      <LineupQueueDialog
        showId={showId}
        open={open}
        onOpenChange={setOpen}
        mode="start"
        canStartBooking={canStartBooking}
        bookingBlockers={bookingBlockers}
        spotIds={spotIds}
      />
    </LineupCallout>
  )
}
