'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { withdrawFromSpotAction } from '@/app/artist-app/actions'
import { portalButton } from '@/components/artist/portal-ui'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

/**
 * «Withdraw» på en bekreftet booking. Spør først — en avmelding kan ikke
 * angres fra portalen — og lar komikeren legge ved en melding til klubben.
 */
export function WithdrawSpotButton({ spotId, showTitle }: { spotId: string; showTitle: string }) {
  const router = useRouter()
  const [open, setOpen] = React.useState(false)
  const [pending, startTransition] = React.useTransition()

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const formData = new FormData(event.currentTarget)

    startTransition(async () => {
      try {
        const result = await withdrawFromSpotAction(formData)
        if (result && 'error' in result && result.error) {
          toast.error(result.error)
          router.refresh()
          return
        }
        setOpen(false)
        toast.success('You have withdrawn. The club has been told.')
        router.refresh()
      } catch {
        toast.error('Something went wrong. Please try again.')
      }
    })
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
      <DialogTrigger asChild>
        <button type="button" className={cn(portalButton.secondary, 'h-8 px-3 text-[12px]')}>
          Withdraw
        </button>
      </DialogTrigger>

      <DialogContent
        showCloseButton
        className="w-[min(26rem,calc(100vw-2rem))] max-w-none gap-0 rounded-2xl bg-[var(--ev-bg)] p-6 text-[var(--ev-text)] ring-1 ring-[var(--ev-line-strong)]"
      >
        <DialogTitle className="text-[17px] font-semibold">Withdraw from {showTitle}?</DialogTitle>
        <DialogDescription className="mt-2 text-[14px] leading-relaxed text-[var(--ev-muted)]">
          The club gets an email right away and decides whether to book someone else. You cannot undo this
          yourself.
        </DialogDescription>

        <form onSubmit={submit} className="mt-5 flex flex-col gap-4">
          <input type="hidden" name="spot_id" value={spotId} />
          <label className="flex flex-col gap-1.5 text-[13px] font-medium">
            <span>
              Message to the club <span className="font-normal text-[var(--ev-faint)]">(optional)</span>
            </span>
            <Textarea
              name="reason"
              maxLength={1000}
              placeholder="Why you cannot make it"
              className="bg-transparent text-[14px]"
            />
          </label>

          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              className={portalButton.secondary}
              onClick={() => setOpen(false)}
              disabled={pending}
            >
              Keep my spot
            </button>
            <button type="submit" className={portalButton.primary} disabled={pending}>
              {pending ? 'Withdrawing…' : 'Withdraw'}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
