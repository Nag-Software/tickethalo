import Link from 'next/link'
import { notFound } from 'next/navigation'
import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react'
import { PublicHeader } from '@/components/public/public-header'
import { Footer } from '@/components/Footer'
import { createAdminClient } from '@/lib/supabase/admin'
import { decideSpotWithdrawalAction } from './actions'

export const metadata = { title: 'Comedian withdrew — Tickethalo' }

/**
 * Klubben svarer på en avmelding (lib/spot-withdrawal.ts).
 *
 * Lenkene i e-posten åpner denne siden, og handlingen skjer først på
 * knappen. E-postfiltre åpner lenker for å sjekke dem; gjorde lenken selv
 * jobben, kunne et filter ha booket en ny komiker før noen hadde lest
 * e-posten. `?answer=` sier bare hvilken knapp klubben trykket på.
 */
export default async function SpotWithdrawalPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>
  searchParams: Promise<{ answer?: string; result?: string }>
}) {
  const { token } = await params
  const { answer, result } = await searchParams

  const db = createAdminClient()
  const { data: withdrawal } = await db
    .from('spot_withdrawals')
    .select('id, show_id, show_requirement_id, artist_id, reason, decision, decided_at')
    .eq('token', token)
    .maybeSingle()

  if (!withdrawal) notFound()

  const showUrl = `/admin-app/shows/${withdrawal.show_id}`
  if (result) return <ResultPage result={result} showUrl={showUrl} />

  const [{ data: show }, { data: artist }, { data: requirement }] = await Promise.all([
    db.from('shows').select('title, date, start_time').eq('id', withdrawal.show_id).maybeSingle(),
    db.from('artists').select('full_name, stage_name').eq('id', withdrawal.artist_id).maybeSingle(),
    withdrawal.show_requirement_id
      ? db.from('show_requirements').select('role_name, submissions_open').eq('id', withdrawal.show_requirement_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ])

  const artistName = artist?.stage_name?.trim() || artist?.full_name || 'The comedian'
  const yesFirst = answer !== 'no'
  const openCall = Boolean(requirement?.submissions_open)

  return (
    <Shell>
      <p className="text-[13px] font-medium text-[var(--ev-accent)]">COMEDIAN WITHDREW</p>
      <h1 className="mt-2 text-balance text-[2rem] font-semibold leading-[1.05] tracking-[-0.035em] sm:text-[2.5rem]">
        {artistName} has withdrawn
      </h1>

      <div className="mt-8 bg-[var(--ev-card)] p-6 sm:p-8" style={{ borderRadius: 'var(--ev-r-card)' }}>
        <dl className="flex flex-col divide-y divide-[var(--ev-line)] border-y border-[var(--ev-line)] text-[14px]">
          <Detail label="Show">{show?.title ?? 'Show'}</Detail>
          <Detail label="Date">{show?.date ? formatDate(show.date) : 'Coming'}</Detail>
          {show?.start_time && <Detail label="Time">{show.start_time.slice(0, 5)}</Detail>}
          <Detail label="Spot">{requirement?.role_name ?? 'Removed from the lineup'}</Detail>
          <Detail label="Comedian">{artistName}</Detail>
        </dl>

        {withdrawal.reason && (
          <p className="mt-5 rounded-xl bg-[var(--ev-card-hover)] px-4 py-3 text-[14px] leading-relaxed">
            <span className="font-medium">Their message:</span> {withdrawal.reason}
          </p>
        )}

        {withdrawal.decision ? (
          <div className="mt-7 flex flex-col gap-3">
            <p className="text-[14px] text-[var(--ev-muted)]">
              {withdrawal.decision === 'rebook'
                ? 'You have already asked Tickethalo to book a new comedian for this spot.'
                : 'You have already chosen to handle this spot yourself.'}
            </p>
            <ShowLink href={showUrl} />
          </div>
        ) : openCall || !requirement ? (
          <div className="mt-7 flex flex-col gap-3">
            <p className="text-[14px] text-[var(--ev-muted)]">
              {openCall
                ? 'This spot is open for applications, so it is filled from the waitlist, not automatically.'
                : 'The spot is no longer on the lineup, so there is nothing to book.'}
            </p>
            <ShowLink href={showUrl} />
          </div>
        ) : (
          <div className="mt-7 flex flex-col gap-2.5">
            <p className="mb-2 text-[15px] font-medium">Should Tickethalo book a new comedian for the spot?</p>
            <div className={yesFirst ? 'flex flex-col gap-2.5 sm:flex-row' : 'flex flex-col-reverse gap-2.5 sm:flex-row-reverse'}>
              <DecisionButton token={token} answer="yes" primary={yesFirst}>
                Yes, book a new comedian
              </DecisionButton>
              <DecisionButton token={token} answer="no" primary={!yesFirst}>
                No, I will handle it
              </DecisionButton>
            </div>
            <p className="text-[12.5px] leading-relaxed text-[var(--ev-muted)]">
              Yes sends offers to the comedians who fit the spot, like normal booking. No leaves the spot empty —
              you can pick someone yourself in the lineup.
            </p>
          </div>
        )}
      </div>
    </Shell>
  )
}

function DecisionButton({
  token,
  answer,
  primary,
  children,
}: {
  token: string
  answer: 'yes' | 'no'
  primary: boolean
  children: React.ReactNode
}) {
  return (
    <form action={decideSpotWithdrawalAction} className="sm:flex-1">
      <input type="hidden" name="token" value={token} />
      <input type="hidden" name="answer" value={answer} />
      <button
        type="submit"
        className={
          primary
            ? 'inline-flex h-12 w-full items-center justify-center bg-[var(--ev-text)] px-5 text-[15px] font-semibold text-[var(--ev-bg)] transition-colors hover:bg-[var(--ev-accent-fill)] hover:text-[var(--ev-accent-ink)]'
            : 'inline-flex h-12 w-full items-center justify-center px-6 text-[15px] font-semibold text-[var(--ev-muted)] ring-1 ring-inset ring-[var(--ev-line-strong)] transition-colors hover:text-[var(--ev-text)] hover:ring-[var(--ev-text)]'
        }
        style={{ borderRadius: 'var(--ev-r-chip)' }}
      >
        {children}
      </button>
    </form>
  )
}

function ShowLink({ href }: { href: string }) {
  return (
    <Link
      href={href}
      className="inline-flex h-11 w-fit items-center justify-center px-5 text-[13px] font-semibold text-[var(--ev-muted)] ring-1 ring-inset ring-[var(--ev-line-strong)] transition-colors hover:text-[var(--ev-text)] hover:ring-[var(--ev-text)]"
      style={{ borderRadius: 'var(--ev-r-chip)' }}
    >
      Open the show
    </Link>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main
      lang="en"
      className="ev-surface flex min-h-svh flex-col bg-[var(--ev-bg)] text-[var(--ev-text)]"
      data-tone="light"
    >
      <PublicHeader tone="light" />
      <section className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center px-4 py-28 md:px-8">
        {children}
      </section>
      <Footer />
    </main>
  )
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-3">
      <dt className="shrink-0 text-[var(--ev-faint)]">{label}</dt>
      <dd className="min-w-0 text-right font-medium">{children}</dd>
    </div>
  )
}

const RESULTS: Record<string, { tone: 'success' | 'neutral' | 'error'; title: string; message: string }> = {
  rebooking: {
    tone: 'success',
    title: 'Booking a new comedian',
    message: 'Offers are going out to the comedians who fit the spot. You can follow it in the lineup.',
  },
  waiting_for_booking: {
    tone: 'success',
    title: 'The spot will be booked',
    message: 'Booking has not started for this show yet. The spot is filled with the rest of the lineup when it does.',
  },
  kept: {
    tone: 'neutral',
    title: 'Nothing will happen',
    message: 'The spot stays empty. You can pick someone yourself in the lineup, or choose Auto-book new there later.',
  },
  already: {
    tone: 'neutral',
    title: 'Already answered',
    message: 'Someone at the club has already answered this one.',
  },
  already_filled: {
    tone: 'neutral',
    title: 'The spot is already filled',
    message: 'Someone is on the spot already, so there was nothing to book.',
  },
  spot_gone: {
    tone: 'neutral',
    title: 'The spot is gone',
    message: 'The spot has been removed from the lineup, so there was nothing to book.',
  },
  open_call: {
    tone: 'neutral',
    title: 'Pick from the waitlist',
    message: 'This spot is open for applications, so it is filled from the waitlist, not automatically.',
  },
  error: {
    tone: 'error',
    title: 'Something went wrong',
    message: 'The answer did not go through. Try again, or open the show and book the spot from the lineup.',
  },
}

function ResultPage({ result, showUrl }: { result: string; showUrl: string }) {
  const outcome = RESULTS[result] ?? RESULTS.error

  return (
    <Shell>
      <div className="bg-[var(--ev-card)] p-7 sm:p-9" style={{ borderRadius: 'var(--ev-r-card)' }}>
        {outcome.tone === 'success' ? (
          <CheckCircle2 className="size-10" style={{ color: 'var(--ev-accent-fill)' }} aria-hidden />
        ) : outcome.tone === 'error' ? (
          <AlertTriangle className="size-10 text-[var(--ev-accent)]" aria-hidden />
        ) : (
          <XCircle className="size-10 text-[var(--ev-faint)]" aria-hidden />
        )}
        <h1 className="mt-5 text-balance text-[1.75rem] font-semibold leading-[1.1] tracking-[-0.03em] sm:text-4xl">
          {outcome.title}
        </h1>
        <p
          role={outcome.tone === 'error' ? 'alert' : undefined}
          className={
            outcome.tone === 'error'
              ? 'mt-2.5 text-[15px] leading-relaxed text-[var(--ev-accent)]'
              : 'mt-2.5 text-[15px] leading-relaxed text-[var(--ev-muted)]'
          }
        >
          {outcome.message}
        </p>
        <div className="mt-7">
          <ShowLink href={showUrl} />
        </div>
      </div>
    </Shell>
  )
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(`${value.slice(0, 10)}T12:00:00`))
}
