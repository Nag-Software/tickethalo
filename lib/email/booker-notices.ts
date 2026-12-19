import { appPath } from '@/lib/app-url'
import { ATTENTION_LEVEL_LABELS, type AttentionAlert } from '@/lib/booking-attention'
import { button, escapeHtml, paragraph, shell, showDateLabel, type EmailTemplate } from './templates'

export type ReviewShow = { id: string; title: string; date: string }

export function needsEmail(alert: AttentionAlert) {
  return alert.level === 'critical' || alert.level === 'warning'
}

export function dashboardMail(alerts: AttentionAlert[]): EmailTemplate {
  const subject = alerts.length === 1
    ? `${ATTENTION_LEVEL_LABELS[alerts[0].level]} – ${alerts[0].showTitle}`
    : `${alerts.length} booking alerts need your attention`
  const rows = alerts.map(alert => ({
    title: [ATTENTION_LEVEL_LABELS[alert.level], alert.showTitle, showDateLabel(alert.showDate), alert.spot].filter(Boolean).join(' · '),
    message: alert.message, action: alert.action, url: appPath(alert.href),
  }))
  return {
    subject,
    text: rows.map(row => [row.title, row.message, row.action, row.url].join('\n')).join('\n\n'),
    html: shell({
      eyebrow: 'Booking alerts', heading: 'Needs attention',
      body: rows.map(row => paragraph(`<strong>${escapeHtml(row.title)}</strong><br>${escapeHtml(row.message)}`) +
        button(escapeHtml(row.url), row.action)).join(''),
    }),
  }
}

export function reviewMail(show: ReviewShow, name: string | null): EmailTemplate {
  const subject = 'Your next line-up is ready for review'
  const greeting = name?.trim() ? `Hi ${name.trim().split(/\s+/)[0]},` : 'Hi,'
  const intro = 'Our auto-booker has suggested a line-up for your upcoming show.'
  const instruction = 'Review, approve or make changes to the line-up before sending out booking requests.'
  const url = appPath(`/admin-app/shows/${show.id}?tab=lineup&review=1`)
  const date = showDateLabel(show.date)
  return {
    subject,
    text: [greeting, intro, show.title, date, instruction, 'Review line-up', url, 'Happy booking,', 'The TicketHalo Team'].join('\n\n'),
    html: shell({
      eyebrow: 'Booking', heading: subject,
      body: paragraph(escapeHtml(greeting)) + paragraph(intro) +
        paragraph(`<strong>${escapeHtml(show.title)}</strong><br>${escapeHtml(date)}`) +
        paragraph(instruction) + button(escapeHtml(url), 'Review line-up') + paragraph('Happy booking,<br>The TicketHalo Team'),
    }),
  }
}
