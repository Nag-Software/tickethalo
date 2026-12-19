import { createAdminClient } from '@/lib/supabase/admin'
import { loadBookingAttention } from '@/lib/booking-attention-data'
import { getLineupQueue } from '@/lib/booking-engine'
import { osloDateString } from '@/lib/booking-schedule'
import { monthOffset } from '@/lib/show-series'
import { dashboardMail, needsEmail, reviewMail } from '@/lib/email/booker-notices'
import { sendPreparedEmail } from '@/lib/email/mailer'
import { FROM_EMAIL, REPLY_TO_EMAIL } from '@/lib/resend'
import type { EmailTemplate } from '@/lib/email/templates'

type Db = ReturnType<typeof createAdminClient>
type Item = { showId: string; id: string }

// A short lease prevents simultaneous cron runs from mailing the same notice.
// A failed run leaves the items available for a later attempt.
async function deliver<T extends Item>(db: Db, profile: { id: string; email: string }, items: T[],
  template: (items: T[]) => EmailTemplate, kind: string) {
  if (!items.length) return 0
  const now = new Date().toISOString()
  const stale = new Date(Date.now() - 10 * 60_000).toISOString()
  const { error } = await db.from('booker_notices').upsert(items.map(item => ({
    profile_id: profile.id, show_id: item.showId, notice_key: item.id,
  })), { onConflict: 'profile_id,notice_key', ignoreDuplicates: true })
  if (error) throw error
  const { data, error: claimError } = await db.from('booker_notices').update({ claimed_at: now })
    .eq('profile_id', profile.id).in('notice_key', items.map(item => item.id))
    .eq('dismissed', false).is('sent_at', null).or(`claimed_at.is.null,claimed_at.lt.${stale}`).select('notice_key')
  if (claimError) throw claimError
  const keys = new Set(data.map(row => row.notice_key))
  if (!keys.size) return 0
  const message = template(items.filter(item => keys.has(item.id)))
  const result = await sendPreparedEmail(kind, { ...message, from: FROM_EMAIL, to: profile.email, replyTo: REPLY_TO_EMAIL })
  const { error: finishError } = await db.from('booker_notices')
    .update({ sent_at: result.success ? now : null, claimed_at: null })
    .eq('profile_id', profile.id).eq('claimed_at', now).in('notice_key', [...keys])
  if (finishError) throw finishError
  if (!result.success) throw new Error('Booker email failed')
  return 1
}

export async function sendBookerNotices() {
  const db = createAdminClient()
  const today = osloDateString()
  const nextMonth = monthOffset(today, 1).slice(0, 7) + '-01'
  const { data: memberships, error } = await db.from('club_memberships').select('club_id, profile_id')
  if (error) throw error
  let sent = 0
  let failed = 0
  for (const clubId of new Set(memberships.map(row => row.club_id))) {
    try {
      const memberIds = memberships.filter(row => row.club_id === clubId).map(row => row.profile_id)
      const [profiles, recurring, attention] = await Promise.all([
        db.from('profiles').select('id, email, full_name').in('id', memberIds).in('role', ['owner', 'admin']),
        db.from('shows').select('id, title, date').eq('club_id', clubId).eq('status', 'draft')
          .is('deleted_at', null).eq('recurring', true).gt('date', today).lt('date', monthOffset(nextMonth, 1)),
        loadBookingAttention(db, [clubId]),
      ])
      if (profiles.error || recurring.error) throw profiles.error ?? recurring.error
      const alerts = attention.filter(needsEmail)
      const shows = recurring.data.filter(show => monthOffset(show.date, -1) <= today)
      const people = [...new Map(profiles.data.filter(p => p.email).map(p => [p.email.toLowerCase(), p])).values()]
      if (!alerts.length && !shows.length) continue
      const ready = new Map<string, boolean>()
      for (const person of people) {
        const { data: previous, error: readError } = await db.from('booker_notices')
          .select('notice_key').eq('profile_id', person.id).or('dismissed.eq.true,sent_at.not.is.null')
        if (readError) throw readError
        const done = new Set(previous.map(row => row.notice_key))
        sent += await deliver(db, person, alerts.filter(a => !done.has(a.id)), dashboardMail, 'booking_alerts')
        for (const show of shows) {
          const id = `${show.id}:lineup-review:${show.date}`
          if (done.has(id)) continue
          if (!ready.has(show.id)) {
            const queue = await getLineupQueue(show.id)
            ready.set(show.id, queue.ok && queue.spots.some(s => !s.locked && s.nowCount > 0 && s.queue.length > 0))
          }
          if (ready.get(show.id)) {
            sent += await deliver(db, person, [{ id, showId: show.id }], () => reviewMail(show, person.full_name), 'lineup_review')
          }
        }
      }
    } catch (error) {
      failed++
      console.error('[Booker notices]', clubId, error)
    }
  }
  return { sent, failed }
}
