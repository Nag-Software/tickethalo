import { createAdminClient } from '@/lib/supabase/admin'
import { appPath } from '@/lib/app-url'
import { runAfterResponse } from '@/lib/background'
import { canWithdrawFromSpot, SPOT_WITHDRAWAL_NOTICE_HOURS } from '@/lib/booking-schedule'
import { ENGINE_STATUSES } from '@/lib/booking-engine'
import { clubContactEmail } from '@/lib/club-contact'
import { notifyClubWaitlist } from '@/lib/waitlist'
import { sendSpotWithdrawalEmail } from '@/lib/email/mailer'
import type { SpotWithdrawalDecision } from '@/types/database'

/**
 * Komikeren melder seg av en bekreftet plass.
 *
 * Fram til 48 timer før showet kan komikeren gjøre det selv. Plassen blir da
 * stående tom og på pause (`rebook_paused_at`, migrasjon 094), og klubben får
 * en e-post med to valg: la Tickethalo booke en ny komiker, eller la plassen
 * stå. Ingenting fylles før klubben har sagt ja.
 *
 * Ikke en `use server`-fil: funksjonene her stoler på `artistId` fra
 * kallstedet, som har sjekket innloggingen.
 */

type Db = ReturnType<typeof createAdminClient>

export type WithdrawResult = { ok: true; showId: string } | { error: string }

export async function withdrawArtistFromSpot(
  artistId: string,
  spotId: string,
  reason: string | null,
): Promise<WithdrawResult> {
  const db = createAdminClient()

  const { data: spot } = await db
    .from('confirmed_spots')
    .select('id, show_id, show_requirement_id, status')
    .eq('id', spotId)
    .eq('artist_id', artistId)
    .maybeSingle()

  if (!spot || spot.status !== 'confirmed') {
    return { error: 'This booking can no longer be withdrawn.' }
  }

  const { data: show } = await db
    .from('shows')
    .select('id, date, start_time')
    .eq('id', spot.show_id)
    .maybeSingle()

  if (!show) return { error: 'This booking can no longer be withdrawn.' }
  if (!canWithdrawFromSpot(show)) {
    return {
      error: `There are less than ${SPOT_WITHDRAWAL_NOTICE_HOURS} hours to the show. Get in touch with the club to withdraw.`,
    }
  }

  // Statusen i filteret er vakten: trykker komikeren to ganger, eller tar
  // klubben hen ut samtidig, er det bare ett av kallene som finner raden.
  const { data: cancelled, error: cancelError } = await db
    .from('confirmed_spots')
    .update({ status: 'cancelled', cancelled_at: new Date().toISOString() })
    .eq('id', spot.id)
    .eq('status', 'confirmed')
    .select('id')

  if (cancelError) return { error: 'The booking could not be withdrawn right now. Try again.' }
  if (!cancelled?.length) return { error: 'This booking can no longer be withdrawn.' }

  // Plassen er tom nå, men skal stå til klubben har svart. Settes før noe
  // annet, så den daglige kjøringen ikke rekker å sende tilbud på den.
  await logOnError('pause spot', db
    .from('show_requirements')
    .update({ rebook_paused_at: new Date().toISOString() })
    .eq('id', spot.show_requirement_id))

  // Tilbudet som ga plassen står som `accepted`. Blir det stående, teller
  // komikeren fortsatt som opptatt på showet — samme opprydding som når
  // klubben tar noen ut (`removeSpotAndReopenAction`).
  await logOnError('cancel offers', db
    .from('booking_offers')
    .update({ status: 'cancelled', responded_at: new Date().toISOString() })
    .eq('show_id', spot.show_id)
    .eq('artist_id', artistId)
    .in('status', ['sent', 'accepted']))

  // Komikeren sa selv nei til showet. Motoren skal ikke spørre hen igjen når
  // plassen bookes på nytt; klubben kan fortsatt velge hen for hånd.
  await logOnError('exclude artist', db
    .from('show_artist_booking_exclusions')
    .upsert({ show_id: spot.show_id, artist_id: artistId, reason: 'artist_withdrew' }, { onConflict: 'show_id,artist_id' }))

  const { data: withdrawal, error: insertError } = await db
    .from('spot_withdrawals')
    .insert({
      confirmed_spot_id: spot.id,
      show_id: spot.show_id,
      show_requirement_id: spot.show_requirement_id,
      artist_id: artistId,
      reason: reason?.trim().slice(0, 1000) || null,
    })
    .select('id')
    .single()

  // Ledig plass: de på ventelisten får beskjed, som når klubben tar noen ut.
  runAfterResponse(`waitlist-${spot.show_requirement_id}`, () => notifyClubWaitlist(spot.show_requirement_id))

  if (insertError || !withdrawal) {
    // Avmeldingen står. Plassen er på pause og vises i lineupen med
    // «Auto-book new», så klubben kan fortsatt fylle den — men uten e-post.
    console.error(`[SpotWithdrawal] Could not record withdrawal of spot ${spot.id}:`, insertError?.message)
  } else {
    runAfterResponse(`spot-withdrawal-${withdrawal.id}`, () => notifyClubOfWithdrawal(withdrawal.id, db))
  }

  return { ok: true, showId: spot.show_id }
}

async function logOnError(label: string, query: PromiseLike<{ error: { message: string } | null }>) {
  const { error } = await query
  if (error) console.error(`[SpotWithdrawal] ${label} failed: ${error.message}`)
}

/** E-posten til klubben, med ja- og nei-lenken. */
export async function notifyClubOfWithdrawal(withdrawalId: string, db: Db = createAdminClient()) {
  const { data: withdrawal } = await db
    .from('spot_withdrawals')
    .select('id, token, reason, show_id, show_requirement_id, artist_id')
    .eq('id', withdrawalId)
    .maybeSingle()
  if (!withdrawal) return { sent: 0 }

  const [{ data: show }, { data: artist }, { data: requirement }] = await Promise.all([
    db.from('shows').select('id, title, date, start_time, club_id').eq('id', withdrawal.show_id).maybeSingle(),
    db.from('artists').select('full_name, stage_name').eq('id', withdrawal.artist_id).maybeSingle(),
    withdrawal.show_requirement_id
      ? db.from('show_requirements').select('role_name, submissions_open').eq('id', withdrawal.show_requirement_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ])
  if (!show?.club_id) return { sent: 0 }

  const recipients = await clubRecipients(db, show.club_id)
  const artistName = artist?.stage_name?.trim() || artist?.full_name || 'A comedian'
  const decisionUrl = (answer: 'yes' | 'no') => appPath(`/spot-withdrawal/${withdrawal.token}?answer=${answer}`)

  let sent = 0
  for (const recipient of recipients) {
    const delivery = await sendSpotWithdrawalEmail({
      email: recipient.email,
      full_name: recipient.full_name,
      artist_name: artistName,
      show_title: show.title,
      show_date: show.date,
      show_time: show.start_time,
      role_name: requirement?.role_name ?? null,
      reason: withdrawal.reason,
      can_rebook: Boolean(requirement) && !requirement?.submissions_open,
      yes_url: decisionUrl('yes'),
      no_url: decisionUrl('no'),
      show_url: appPath(`/admin-app/shows/${show.id}`),
    })
    if (delivery.success) sent++
  }

  if (recipients.length === 0 || sent === 0) {
    console.error(`[SpotWithdrawal] Notice for withdrawal ${withdrawal.id} reached nobody (${recipients.length} recipients)`)
  }
  return { sent }
}

/** Alle med tilgang til klubben. Uten medlemmer: klubbens kontaktadresse. */
async function clubRecipients(db: Db, clubId: string) {
  const [{ data: memberships }, { data: club }] = await Promise.all([
    db.from('club_memberships').select('profile_id').eq('club_id', clubId),
    db.from('clubs').select('contact_email, support_email').eq('id', clubId).maybeSingle(),
  ])

  const profileIds = (memberships ?? []).map((row) => row.profile_id)
  const { data: members } = profileIds.length > 0
    ? await db.from('profiles').select('email, full_name').in('id', profileIds)
    : { data: [] as Array<{ email: string; full_name: string | null }> }

  const list: Array<{ email: string; full_name: string | null }> = (members ?? []).filter((member) => member.email)
  const fallback = club ? clubContactEmail(club) : null
  if (list.length === 0 && fallback) list.push({ email: fallback, full_name: null })

  return [...new Map(list.map((member) => [member.email.toLowerCase(), member])).values()]
}

export type WithdrawalDecisionResult =
  | { result: 'missing' }
  | { result: 'already'; decision: SpotWithdrawalDecision }
  | { result: 'kept' }
  | { result: 'rebooking'; showId: string }
  | { result: 'waiting_for_booking'; showId: string }
  | { result: 'already_filled'; showId: string }
  | { result: 'spot_gone'; showId: string }
  | { result: 'open_call'; showId: string }

/**
 * Klubbens svar. `rebook`: motoren fyller plassen. `keep`: ingenting skjer —
 * plassen står på pause, og klubben kan fortsatt velge selv eller trykke
 * «Auto-book new» i lineupen.
 */
export async function decideSpotWithdrawal(
  token: string,
  decision: SpotWithdrawalDecision,
): Promise<WithdrawalDecisionResult> {
  const db = createAdminClient()

  const { data: existing } = await db
    .from('spot_withdrawals')
    .select('decision')
    .eq('token', token)
    .maybeSingle()
  if (!existing) return { result: 'missing' }
  if (existing.decision) return { result: 'already', decision: existing.decision }

  // Svaret gis én gang. Trykker to fra klubben samtidig, vinner den første.
  const { data: withdrawal } = await db
    .from('spot_withdrawals')
    .update({ decision, decided_at: new Date().toISOString() })
    .eq('token', token)
    .is('decision', null)
    .select('show_id, show_requirement_id')
    .maybeSingle()

  if (!withdrawal) {
    const { data: after } = await db.from('spot_withdrawals').select('decision').eq('token', token).maybeSingle()
    return after?.decision ? { result: 'already', decision: after.decision } : { result: 'missing' }
  }

  if (decision === 'keep') return { result: 'kept' }

  const showId = withdrawal.show_id
  if (!withdrawal.show_requirement_id) return { result: 'spot_gone', showId }

  const [{ data: requirement }, { count: filled }, { data: show }] = await Promise.all([
    db.from('show_requirements').select('id, quantity, submissions_open').eq('id', withdrawal.show_requirement_id).maybeSingle(),
    db.from('confirmed_spots')
      .select('*', { count: 'exact', head: true })
      .eq('show_requirement_id', withdrawal.show_requirement_id)
      .in('status', ['confirmed', 'completed', 'paid']),
    db.from('shows').select('status').eq('id', showId).maybeSingle(),
  ])

  if (!requirement) return { result: 'spot_gone', showId }
  // Åpne plasser fylles fra ventelisten, ikke av motoren.
  if (requirement.submissions_open) return { result: 'open_call', showId }
  // Klubben kan ha fylt plassen selv før hen svarte.
  if ((filled ?? 0) >= Math.max(requirement.quantity, 1)) return { result: 'already_filled', showId }

  // Samme som «Auto-book new» i lineupen (`resumeAutoBookingAction`): pausen
  // nulles og bølgen starter forfra på plassen.
  const { startAutoBooking, runAutomaticBookingForShow } = await import('@/lib/actions/booking')
  try {
    const { error } = await db
      .from('show_requirements')
      .update({ rebook_paused_at: null })
      .eq('id', requirement.id)
    if (error) throw new Error(error.message)

    await startAutoBooking(showId, requirement.id, { restart: true })
  } catch (error) {
    // Svaret er alt lagret. Uten dette sier lenken «allerede besvart», og
    // klubben får ikke prøvd igjen.
    await logOnError('reset decision', db
      .from('spot_withdrawals')
      .update({ decision: null, decided_at: null })
      .eq('token', token))
    throw error
  }

  const running = ENGINE_STATUSES.includes(show?.status as (typeof ENGINE_STATUSES)[number])
  if (!running) return { result: 'waiting_for_booking', showId }

  runAfterResponse(`spot-withdrawal-rebook-${requirement.id}`, () => runAutomaticBookingForShow(showId))
  return { result: 'rebooking', showId }
}
