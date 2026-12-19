'use client'

import * as React from 'react'
import { Lock, LockOpen, Megaphone, Send } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import {
  setSubmissionsAudienceAction,
  setSubmissionsDeadlineAction,
  setShowApplicationsOpenAction,
} from '@/lib/actions/submissions'
import { sendOfferToArtistAction, setRequirementLockedAction } from '../actions'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { ArtistPicker, type LineupArtist } from '@/components/admin/artist-picker'
import type { SubmissionsAudience } from '@/types/database'

/**
 * Delene lineup-fanen er tegnet med.
 *
 * Fanen har to tilstander — kriteriene før booking (`requirements-tab`) og
 * plassene under booking (`lineup-tab`) — og de skal se ut som samme side.
 * Rammen, plassnummeret, ikonknappene og fotkortet bor derfor her, slik at et
 * designgrep treffer begge.
 */

/** Kortflaten én lineup-plass tegnes på. */
export const spotCardClass = 'rounded-2xl border bg-card shadow-sm'

/** Plassnummeret først i korthodet. */
export function SpotNumber({
  position,
  className,
  ...props
}: { position: number } & React.ComponentProps<'span'>) {
  return (
    <span
      {...props}
      className={cn(
        'flex size-8 shrink-0 items-center justify-center rounded-full bg-[var(--ev-accent-fill)]/10 text-[13px] font-semibold tabular-nums text-foreground',
        className
      )}
    >
      {position}
    </span>
  )
}

/** Duplisér- og slett-knappene ytterst i korthodet. */
export function SpotIconButton({
  tone = 'muted',
  className,
  ...props
}: { tone?: 'muted' | 'danger' } & React.ComponentProps<'button'>) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        'inline-flex size-9 shrink-0 items-center justify-center rounded-lg border bg-background transition-colors disabled:opacity-50',
        tone === 'danger'
          ? 'border-destructive/30 text-destructive hover:bg-destructive/10'
          : 'text-muted-foreground hover:bg-muted hover:text-foreground',
        className
      )}
    />
  )
}

/**
 * «Lock spot» i korthodet (Tom, ClickUp «Line Up fane»). En låst plass fyller
 * auto-bookeren aldri — bookeren velger komikeren selv. Samme knapp før og
 * under booking, og samme lås som i «Review your line-up».
 */
export function LockSpotButton({
  showId,
  requirementId,
  roleName,
  locked,
  disabled,
}: {
  showId: string
  requirementId: string
  roleName: string
  locked: boolean
  disabled?: boolean
}) {
  const router = useRouter()
  const [isPending, startTransition] = React.useTransition()

  function toggle() {
    const fd = new FormData()
    fd.set('show_id', showId)
    fd.set('req_id', requirementId)
    fd.set('locked', String(!locked))
    startTransition(async () => {
      try {
        await setRequirementLockedAction(fd)
        toast.success(locked
          ? `${roleName} unlocked. The auto-booker can fill it again.`
          : `${roleName} locked. The auto-booker leaves it to you.`)
        router.refresh()
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Could not change the lock')
      }
    })
  }

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={disabled || isPending}
      aria-pressed={locked}
      aria-label={locked ? `Unlock the ${roleName} spot` : `Lock the ${roleName} spot`}
      title={locked ? 'Locked: the auto-booker does not fill this spot. Click to unlock.' : 'Lock spot: the auto-booker will not fill it'}
      className={cn(
        'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors disabled:opacity-50',
        locked
          ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300'
          : 'bg-background text-muted-foreground hover:bg-muted hover:text-foreground',
      )}
    >
      {locked ? <Lock className="size-4" /> : <LockOpen className="size-4" />}
      <span className="hidden sm:inline">{locked ? 'Locked' : 'Lock spot'}</span>
    </button>
  )
}

/**
 * Bookeren bekrefter et enkelt tilbud uten å starte booking for resten.
 */
export function ChooseComedianButton({
  showId,
  requirementId,
  roleName,
  artists,
  disabled,
}: {
  showId: string
  requirementId: string
  roleName: string
  artists: LineupArtist[]
  disabled?: boolean
}) {
  const router = useRouter()
  const [open, setOpen] = React.useState(false)
  const [isPending, startTransition] = React.useTransition()

  const [selected, setSelected] = React.useState<LineupArtist | null>(null)
  const [errorMessage, setErrorMessage] = React.useState('')

  function changeOpen(next: boolean) {
    if (isPending) return
    setOpen(next)
    setSelected(null)
    setErrorMessage('')
  }

  function sendRequest() {
    if (!selected || disabled || isPending) return
    setErrorMessage('')
    const fd = new FormData()
    fd.set('show_id', showId)
    fd.set('artist_id', selected.id)
    fd.set('show_requirement_id', requirementId)
    startTransition(async () => {
      try {
        await sendOfferToArtistAction(fd)
        setOpen(false)
        toast.success(`Request sent to ${selected.stage_name ?? selected.full_name}.`)
        router.refresh()
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Could not send the request')
      }
    })
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" disabled={disabled || isPending}
          aria-label={`Choose a comedian for the ${roleName} spot`}
          className="h-9 shrink-0 rounded-lg px-2.5 text-xs">
          <Send />
          <span className="hidden sm:inline">Choose comedian</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto" showCloseButton={!isPending}>
        <DialogHeader className="pr-6">
          <DialogTitle>Choose comedian</DialogTitle>
          <DialogDescription>{roleName} spot · Show stays in Planning</DialogDescription>
        </DialogHeader>
        <ArtistPicker roleName={roleName} artists={artists} selectedId={selected?.id} disabled={isPending}
          onPick={artist => {
            setSelected(artist)
            setErrorMessage('')
          }} />
        <div className="space-y-3 border-t pt-3">
          <p aria-live="polite" className="break-words text-sm text-muted-foreground empty:hidden">
            {selected && <>Send to <strong className="text-foreground">{selected.stage_name ?? selected.full_name}</strong></>}
          </p>
          {errorMessage && <p role="alert" className="text-sm text-destructive">{errorMessage}</p>}
          <DialogFooter className="flex-row justify-end">
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={isPending}>Cancel</Button>
            </DialogClose>
            <Button type="button" disabled={!selected || disabled || isPending} onClick={sendRequest}>
              <Send /> {isPending ? 'Sending…' : 'Send request'}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Fotkortet under lineupen — det ene steget videre herfra: start booking før
 * tilbudene er ute, publiser lineupen etter.
 */
export function LineupCallout({
  title,
  action,
  children,
}: {
  title: string
  /** Knappen til høyre. Uten den får teksten hele bredden. */
  action?: React.ReactNode
  /** Forklaringen under tittelen. */
  children: React.ReactNode
}) {
  return (
    <div className={cn(spotCardClass, 'flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:gap-4 sm:px-5')}>
      <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-[var(--ev-accent-fill)]/10 text-[var(--ev-accent-fill)]">
        <Megaphone className="size-5" />
      </span>
      <div className="min-w-0 flex-1 space-y-0.5">
        <h3 className="text-sm font-bold">{title}</h3>
        {children}
      </div>
      {action != null && <div className="shrink-0 sm:ml-2">{action}</div>}
    </div>
  )
}

// ─── ApplicationsCard ─────────────────────────────────────────────────────────

/**
 * Søknadene for hele showet, øverst på Applications-fanen (Tom, ClickUp
 * 2026-12-01): én bryter, hvem som får søke, og fristen.
 *
 * Før hadde hver plass sin bryter på Lineup-fanen, og søknadsinnstillingene
 * sto der også. Nå bor alt som har med søknadene å gjøre, her. Bryteren
 * åpner eller lukker alle plassene (`setShowApplicationsOpenAction`).
 *
 * Bryteren slår om med en gang (`useOptimistic`), og er tegnet med «On»/«Off»
 * så den ikke kan leses som et merke som sier at showet allerede er åpent.
 * Publikum og frist skrives med en gang de endres — en lagre-knapp for et
 * nedtrekk og en dato ville vært en knapp for mye.
 */
export function ApplicationsCard({
  showId,
  open,
  hasSpots,
  audience,
  closeAt,
  rosterSize,
  disabled,
}: {
  showId: string
  /** Minst én plass er åpen for søknader. */
  open: boolean
  hasSpots: boolean
  audience: SubmissionsAudience
  closeAt: string | null
  rosterSize: number
  disabled: boolean
}) {
  const router = useRouter()
  const [pending, startTransition] = React.useTransition()
  const [shown, setShown] = React.useOptimistic(open)

  /* `<input type="date">` vil ha «2025-10-02». Verdien er lagret som slutten
     av dagen i UTC, så vi leser den lokalt for å unngå å vise dagen før. */
  const dateValue = closeAt
    ? new Date(new Date(closeAt).getTime() - new Date(closeAt).getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 10)
    : ''

  function save(action: (fd: FormData) => Promise<void>, fd: FormData, failure: string) {
    fd.set('show_id', showId)
    startTransition(async () => {
      try {
        await action(fd)

        router.refresh()
      } catch (err: unknown) {
        toast.error((err as Error)?.message ?? failure)
      }
    })
  }

  function toggle() {
    const next = !shown
    const fd = new FormData()
    fd.set('show_id', showId)
    fd.set('open', String(next))
    // Samme transition som lagringen: `useOptimistic` holder verdien til den
    // er ferdig, og da har siden hentet serverens verdi.
    startTransition(async () => {
      setShown(next)
      try {
        await setShowApplicationsOpenAction(fd)
        toast.success(next ? 'Applications are open' : 'Applications are closed')
        router.refresh()
      } catch (err: unknown) {
        toast.error((err as Error)?.message ?? 'Could not change applications')
      }
    })
  }

  const locked = disabled || pending || !hasSpots

  return (
    <div className={cn(spotCardClass, 'space-y-3 px-4 py-3.5 sm:px-5')}>
      <div className="flex items-start gap-3">
        <Megaphone className="mt-0.5 size-[18px] shrink-0 text-[var(--ev-accent-fill)]" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold">Applications</p>
          <p className="text-[13px] text-muted-foreground">
            {hasSpots
              ? 'Let comedians apply to be on your lineup.'
              : 'Add spots to the lineup first. Then you can let comedians apply.'}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          onClick={toggle}
          disabled={locked}
          aria-checked={shown}
          aria-label="Applications"
          className={cn(
            'inline-flex h-[26px] shrink-0 cursor-pointer items-center gap-2 rounded-4xl border px-2.5 text-xs font-medium transition-colors',
            'disabled:cursor-not-allowed disabled:opacity-60',
            shown
              ? 'border-primary/40 bg-primary/10 text-foreground hover:bg-primary/15'
              : 'border-border bg-background text-muted-foreground hover:text-foreground'
          )}
        >
          <span
            aria-hidden
            className={cn(
              'relative inline-flex h-3.5 w-6 shrink-0 items-center rounded-full transition-colors',
              shown ? 'bg-primary' : 'bg-muted-foreground/30'
            )}
          >
            <span
              className={cn(
                'absolute size-2.5 rounded-full bg-background shadow-sm transition-transform',
                shown ? 'translate-x-3' : 'translate-x-0.5'
              )}
            />
          </span>
          <span className={cn('w-5 text-left', shown && 'text-primary')}>{shown ? 'On' : 'Off'}</span>
        </button>
      </div>

      {shown && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t pt-3">
          <span className="text-[13px] font-medium whitespace-nowrap">Open to</span>
          <div className="flex items-center gap-0.5 rounded-4xl bg-muted p-[3px]">
            {(['roster', 'everyone'] as const).map((value) => (
              <button
                key={value}
                type="button"
                disabled={disabled || pending}
                aria-pressed={audience === value}
                onClick={() => {
                  if (audience === value) return
                  const fd = new FormData()
                  fd.set('submissions_audience', value)
                  save(setSubmissionsAudienceAction, fd, 'Could not change who can apply')
                }}
                className={cn(
                  'h-[26px] cursor-pointer rounded-4xl px-3 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60',
                  audience === value
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {value === 'roster' ? 'Our comedians' : 'Everyone'}
              </button>
            ))}
          </div>
          <span className="text-[13px] whitespace-nowrap text-muted-foreground">
            {audience === 'roster' ? `${rosterSize} on your list` : 'Everyone approved on Tickethalo'}
          </span>

          <label className="flex items-center gap-1.5 text-[13px] whitespace-nowrap text-muted-foreground sm:ml-auto">
            <span>Closes</span>
            <Input
              type="date"
              defaultValue={dateValue}
              disabled={disabled || pending}
              aria-label="Application deadline"
              onChange={(event) => {
                const fd = new FormData()
                fd.set('submissions_close_at', event.target.value)
                save(setSubmissionsDeadlineAction, fd, 'Could not set the deadline')
              }}
              className="h-[30px] w-[148px] rounded-lg border-input px-2 text-[13px] shadow-none"
            />
          </label>
        </div>
      )}
    </div>
  )
}

/**
 * Etikett og kontroll på samme linje.
 *
 * Var en versal-etikett over kontrollen. Det kostet 26px per rad uten å si
 * mer enn «Energy» gjør inne i ruten, og lineupen ble dobbelt så høy som
 * den trengte.
 */
