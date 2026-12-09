import { randomUUID } from 'node:crypto'
import type { CreateEmailOptions } from 'resend'
import { resend, FROM_EMAIL, REPLY_TO_EMAIL, fromWithName } from '@/lib/resend'
import { createAdminClient } from '@/lib/supabase/admin'
import QRCode from 'qrcode'
import { formatTicketCode } from '@/lib/tickets'
import { orgNumberLabel, receiptVatNote } from '@/lib/ticket-vat'
import {
  artistApprovedTemplate,
  artistFeeTemplate,
  bookingConfirmedTemplate,
  clubWelcomeTemplate,
  comedianLoginTemplate,
  bookingOfferTemplate,
  escapeHtml,
  lineupFullTemplate,
  offerDeclinedTemplate,
  offerReminderTemplate,
  offerWithdrawnByClubTemplate,
  offerWithdrawnConflictTemplate,
  removedFromLineupTemplate,
  showCancelledTemplate,
  showDateLabel,
  spotAvailableTemplate,
  spotFilledTemplate,
  type EmailTemplate,
  type OfferTemplateInput,
} from './templates'
import { spotWithdrawalTemplate, waitlistSpotOpenTemplate } from './templates'

export type EmailResult = { success: boolean; resendId?: string; error?: string }

// ─────────────────────────────────────────────────────────────
// Utsendingen — ett sted for alle e-poster
// ─────────────────────────────────────────────────────────────

/**
 * Feil det er verdt å prøve igjen på. Resend slipper to kall i sekundet, og en
 * bølge med tilbud eller en avlysning til en hel lineup treffer den grensen.
 * Alt annet (ugyldig adresse, feil nøkkel, uverifisert domene) gir samme svar
 * neste gang også.
 */
export const RETRYABLE_ERRORS = new Set(['rate_limit_exceeded', 'application_error', 'internal_server_error'])
export const RETRY_DELAYS_MS = [700, 1800]

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Domener som er reservert for testing og aldri kan ta imot e-post
 * (RFC 2606 og 6761). Testdataene bruker dem bevisst, f.eks.
 * scripts/invite-link-test-data.mjs, og Resend avviser dem med
 * `validation_error`. Uten dette ble hver test en «feilet e-post» på
 * superadmins oversikt.
 */
const RESERVED_DOMAINS = ['example.com', 'example.net', 'example.org']
const RESERVED_TLDS = ['test', 'example', 'invalid', 'localhost']

export function isUndeliverableTestAddress(address: string): boolean {
  // «Navn <adresse>» eller bare adressen.
  const email = (address.match(/<([^>]+)>/)?.[1] ?? address).trim().toLowerCase()
  const domain = email.split('@')[1]
  if (!domain) return false
  if (RESERVED_DOMAINS.some((reserved) => domain === reserved || domain.endsWith(`.${reserved}`))) return true
  return RESERVED_TLDS.includes(domain.split('.').pop() ?? '')
}

/**
 * Sender én e-post, med nye forsøk og spor.
 *
 * - Samme `idempotencyKey` på alle forsøk: svarte Resend ikke, men sendte
 *   likevel, gir neste forsøk ikke en e-post til.
 * - En feil logges her, ikke hos kallstedet. Halvparten av kallstedene leste
 *   aldri resultatet, og en e-post som ikke gikk ut var usynlig.
 * - Hver utsending får en rad i `email_logs`, så «fikk hen e-posten?» kan
 *   besvares uten å lete i Resend.
 *
 * Kaster aldri. En e-post som feiler skal ikke velte handlingen som sendte den.
 */
async function deliver(templateName: string, payload: CreateEmailOptions): Promise<EmailResult> {
  // Testadresser hoppes over: ingen utsending, ingen rad i email_logs.
  const recipients = (Array.isArray(payload.to) ? payload.to : [payload.to])
  const deliverable = recipients.filter((address) => !isUndeliverableTestAddress(address))
  if (deliverable.length === 0) {
    console.info(`[Email] ${templateName} to ${recipients.join(', ')} skipped: reserved test domain`)
    return { success: true }
  }
  if (deliverable.length < recipients.length) payload = { ...payload, to: deliverable }

  const recipient = deliverable.join(', ')
  const idempotencyKey = randomUUID()
  let failure = 'unknown error'

  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    let retryable = false
    try {
      const { data, error } = await resend.emails.send(payload, { idempotencyKey })
      if (!error) {
        await logDelivery({ templateName, recipient, subject: payload.subject, resendId: data?.id ?? null })
        return { success: true, resendId: data?.id }
      }
      failure = `${error.name}: ${error.message}`
      retryable = RETRYABLE_ERRORS.has(error.name) || (error.statusCode ?? 0) >= 500
    } catch (err) {
      // Nettverket, ikke Resend: alltid verdt et nytt forsøk.
      failure = err instanceof Error ? err.message : String(err)
      retryable = true
    }

    if (!retryable || attempt === RETRY_DELAYS_MS.length) break
    await wait(RETRY_DELAYS_MS[attempt])
  }

  console.error(`[Email] ${templateName} to ${recipient} failed: ${failure}`)
  await logDelivery({ templateName, recipient, subject: payload.subject, error: failure })
  return { success: false, error: failure }
}

/**
 * Én ferdig bygd e-post gjennom samme utsending som resten: nye forsøk og en
 * rad i `email_logs`. For e-poster som ikke har en egen mal her, som
 * testutsendelsen i «Send e-mail about show».
 */
export async function sendPreparedEmail(templateName: string, payload: CreateEmailOptions): Promise<EmailResult> {
  return deliver(templateName, payload)
}

async function logDelivery(entry: {
  templateName: string
  recipient: string
  subject?: string
  resendId?: string | null
  error?: string
}) {
  try {
    const sent = !entry.error
    const { error } = await createAdminClient().from('email_logs').insert({
      recipient_email: entry.recipient,
      subject: entry.subject ?? null,
      template_name: entry.templateName,
      resend_email_id: entry.resendId ?? null,
      status: sent ? 'sent' : 'failed',
      error_message: entry.error ?? null,
      sent_at: sent ? new Date().toISOString() : null,
    })
    if (error) console.warn(`[Email] Could not write email_logs for ${entry.templateName}: ${error.message}`)
  } catch (err) {
    // Loggen er et spor, ikke en del av utsendingen.
    console.warn(`[Email] Could not write email_logs for ${entry.templateName}:`, err)
  }
}

// ─────────────────────────────────────────────────────────────
// Komikerpostene — malene ligger i ./templates
// ─────────────────────────────────────────────────────────────
async function sendArtistEmail(templateName: string, to: string, template: EmailTemplate): Promise<EmailResult> {
  return deliver(templateName, {
    from: FROM_EMAIL,
    to,
    replyTo: REPLY_TO_EMAIL,
    subject: template.subject,
    text: template.text,
    html: template.html,
  })
}

export async function sendArtistApprovedEmail(opts: {
  email: string
  full_name: string
  portal_url: string
}): Promise<EmailResult> {
  return sendArtistEmail('artist_approved', opts.email, artistApprovedTemplate(opts))
}

export async function sendBookingOfferEmail(opts: OfferTemplateInput & {
  email: string
  token: string
}): Promise<EmailResult> {
  return sendArtistEmail('booking_offer', opts.email, bookingOfferTemplate(opts))
}

export async function sendSpotAvailableEmail(opts: OfferTemplateInput & {
  email: string
  token: string
}): Promise<EmailResult> {
  return sendArtistEmail('spot_available', opts.email, spotAvailableTemplate(opts))
}

/** Én påminnelse per tilbud, tett på fristen. Se lib/booking-schedule.ts. */
export async function sendOfferReminderEmail(opts: OfferTemplateInput & {
  email: string
}): Promise<EmailResult> {
  return sendArtistEmail('offer_reminder', opts.email, offerReminderTemplate(opts))
}

/** Tilbudet er trukket fordi komikeren tok en kolliderende kveld. */
export async function sendOfferWithdrawnConflictEmail(opts: {
  email: string
  full_name: string
  show_title: string
  show_date: string
  booked_show_title?: string | null
}): Promise<EmailResult> {
  return sendArtistEmail('offer_withdrawn_conflict', opts.email, offerWithdrawnConflictTemplate(opts))
}

export async function sendBookingConfirmedEmail(opts: {
  email: string
  full_name: string
  show_title: string
  show_date: string
  show_time?: string | null
  venue?: string | null
  role_name?: string | null
  duration_label?: string | null
  fee_label?: string | null
  gig_type_label?: string | null
  unpaid_note?: string | null
  portal_url?: string | null
  /** true når klubben satte komikeren rett inn, uten at hen svarte på et tilbud. */
  added_by_club?: boolean
}): Promise<EmailResult> {
  return sendArtistEmail('booking_confirmed', opts.email, bookingConfirmedTemplate(opts))
}

/** Showet er avlyst — til dem som sto i lineupen, og til dem med et åpent tilbud. */
export async function sendShowCancelledEmail(opts: {
  email: string
  full_name: string
  show_title: string
  show_date: string
  club_name?: string | null
  /** true = sto i lineupen. false = hadde bare et tilbud som ikke var besvart. */
  booked: boolean
}): Promise<EmailResult> {
  return sendArtistEmail('show_cancelled', opts.email, showCancelledTemplate(opts))
}

/** Klubben tok komikeren ut av lineupen; showet går som planlagt. */
export async function sendRemovedFromLineupEmail(opts: {
  email: string
  full_name: string
  show_title: string
  show_date: string
  club_name?: string | null
}): Promise<EmailResult> {
  return sendArtistEmail('removed_from_lineup', opts.email, removedFromLineupTemplate(opts))
}

/** Klubben trakk et tilbud komikeren ikke hadde svart på. */
export async function sendOfferWithdrawnByClubEmail(opts: {
  email: string
  full_name: string
  show_title: string
  show_date: string
  club_name?: string | null
}): Promise<EmailResult> {
  return sendArtistEmail('offer_withdrawn_by_club', opts.email, offerWithdrawnByClubTemplate(opts))
}

export async function sendOfferDeclinedEmail(opts: {
  email: string
  full_name: string
  show_title: string
  show_date: string
  portal_url?: string | null
}): Promise<EmailResult> {
  return sendArtistEmail('offer_declined', opts.email, offerDeclinedTemplate(opts))
}

export async function sendSpotFilledEmail(opts: {
  email: string
  full_name: string
  show_title?: string | null
}): Promise<EmailResult> {
  return sendArtistEmail('spot_filled', opts.email, spotFilledTemplate(opts))
}

/**
 * «Line-up is booked – Publish?» — til klubben, ikke til en komiker.
 *
 * Går gjennom samme `deliver` som resten, så den får nye forsøk og en rad i
 * `email_logs`. Hvem som får den og når avgjøres i `lib/actions/booking.ts`.
 */
/** Klubben er opprettet av superadmin. Se `lib/club-onboarding.ts`. */
export async function sendClubWelcomeEmail(opts: Parameters<typeof clubWelcomeTemplate>[0] & {
  email: string
}): Promise<EmailResult> {
  return sendArtistEmail('club_welcome', opts.email, clubWelcomeTemplate(opts))
}

/** Komikerprofilen er koblet fra en klubbinnlogging. Se `lib/comedian-link.ts`. */
export async function sendComedianLoginEmail(opts: Parameters<typeof comedianLoginTemplate>[0]): Promise<EmailResult> {
  return sendArtistEmail('comedian_login', opts.email, comedianLoginTemplate(opts))
}

export async function sendLineupFullEmail(opts: Parameters<typeof lineupFullTemplate>[0] & {
  email: string
}): Promise<EmailResult> {
  return sendArtistEmail('lineup_full', opts.email, lineupFullTemplate(opts))
}

/**
 * Honorar-eposten etter showet: beløpet og en lenke til `/fee/[token]`, der
 * resten står. Regnestykket ligger i `lib/artist-fees.ts`, siden og
 * referansen i `lib/fee-invoices.ts`.
 */
export async function sendArtistFeeEmail(opts: {
  email: string
  full_name: string
  show_title: string
  show_date: string
  amount: number
  currency: string
  invoice_url: string
  /** Satt når klubben har moms på billettene: grunnlaget er uten den. */
  ticket_vat_percent?: number | null
}): Promise<EmailResult> {
  return sendArtistEmail('artist_fee', opts.email, artistFeeTemplate(opts))
}

// ─────────────────────────────────────────────────────────────
// Ticket purchase confirmation
// ─────────────────────────────────────────────────────────────
/**
 * Selgeren av billetten. Klubben er arrangør og selger — Tickethalo
 * formidler adgangen. Blokken må stå på billetten uansett hva klubben har
 * skrudd på av kvitteringsepost i Stripe.
 */
export type TicketSeller = {
  name: string
  legal_name?: string | null
  org_number?: string | null
  support_email?: string | null
  /** Avgjør om nummeret heter CVR-nr eller Org.nr. Se `lib/ticket-vat.ts`. */
  country?: string | null
  /** Moms i billettprisen. 0 eller tom = unntatt (Norge). */
  ticket_vat_bps?: number | null
}

export type PurchasedTicket = {
  code: string
  /** Navnet billetten gjelder. Null viser kjøperens eget navn. */
  holderName?: string | null
  /** Billettypen, f.eks. «Student». Vises ved siden av nummeret. */
  typeName?: string | null
  /** Adressen QR-koden peker på. Én per billett. */
  verificationUrl: string
}

/**
 * Billettene i én ordre.
 *
 * Én e-post med én QR per billett, framfor én e-post per billett: kjøpte du
 * fire, skal du ikke lete i fire tråder i døra. Hver QR er sin egen
 * vedlegg-CID, fordi e-postklienter ikke deler bilder mellom blokker.
 */
/** «Billett 2 av 3 · Student». Typen står bare når den finnes. */
export function ticketLabel(ticket: Pick<PurchasedTicket, 'typeName'>, index: number, count: number) {
  const base = count > 1 ? `Ticket ${index + 1} of ${count}` : 'Ticket'
  const type = ticket.typeName?.trim()
  return type ? `${base} · ${type}` : base
}

export async function sendTicketPurchaseEmail(opts: {
  email: string
  buyer_name: string
  show_title: string
  show_date: string
  show_time?: string | null
  venue_name: string
  venue_address?: string | null
  tickets: PurchasedTicket[]
  seller?: TicketSeller | null
  /** Gratisbillett: ingen betaling å takke for, og ingen pris å si noe om. */
  free?: boolean
}): Promise<EmailResult> {
  const tickets = opts.tickets.filter((ticket) => ticket.code)
  if (tickets.length === 0) return { success: false, error: 'no tickets to send' }

  const many = tickets.length > 1
  const subject = many
    ? `Your tickets for ${opts.show_title} (${tickets.length})`
    : `Your ticket for ${opts.show_title}`

  try {
    const attachments = await Promise.all(
      tickets.map(async (ticket, index) => ({
        filename: `tickethalo-ticket-${index + 1}.png`,
        content: await QRCode.toBuffer(ticket.verificationUrl, {
          type: 'png',
          errorCorrectionLevel: 'M',
          margin: 2,
          width: 360,
          color: { dark: '#111827', light: '#ffffff' },
        }),
        contentType: 'image/png',
        contentId: `ticket-qr-${index + 1}`,
      })),
    )

    const displayName = escapeHtml(opts.buyer_name || opts.email)
    const showTitle = escapeHtml(opts.show_title || 'Tickethalo')
    const dateLabel = showDateLabel(opts.show_date, 'en-GB') || 'Date to be announced'
    const showDate = escapeHtml(dateLabel)
    const showTime = escapeHtml(opts.show_time || 'Time to be announced')
    const venueName = escapeHtml(opts.venue_name || 'Venue to be announced')
    const venueAddress = escapeHtml(opts.venue_address)

    const seller = opts.seller ?? null
    const sellerName = seller?.legal_name?.trim() || seller?.name?.trim() || null
    const orgLabel = orgNumberLabel(seller?.country)
    const vatNote = receiptVatNote(seller ?? {})
    const sellerLines = [
      sellerName,
      seller?.org_number ? `${orgLabel} ${seller.org_number}` : null,
      seller?.support_email,
    ].filter((line): line is string => Boolean(line))

    // Gratisbilletter har ingen pris å si noe om. Betalte sier hva som
    // gjelder der klubben er: unntatt i Norge, inkl. moms i Danmark og Sverige.
    const priceText = opts.free ? '' : `\n${vatNote}`
    const sellerText = sellerName
      ? `\nSeller and organiser: ${sellerLines.join(' · ')}\nTicket sold through Tickethalo. Questions about the event should go to the organiser.${priceText}\n`
      : ''

    const sellerHtml = sellerName
      ? `
                <div style="margin-top:26px;border-top:1px solid #e4e4e7;padding-top:18px">
                  <div style="font-size:12px;color:#71717a;font-weight:700;text-transform:uppercase;letter-spacing:0.08em">Seller and organiser</div>
                  <div style="font-size:15px;font-weight:700;color:#18181b;margin-top:6px">${escapeHtml(sellerName)}</div>
                  ${seller?.org_number ? `<div style="font-size:13px;color:#52525b;margin-top:2px">${orgLabel} ${escapeHtml(seller.org_number)}</div>` : ''}
                  ${seller?.support_email ? `<div style="font-size:13px;color:#52525b;margin-top:2px"><a href="mailto:${escapeHtml(seller.support_email)}" style="color:#52525b">${escapeHtml(seller.support_email)}</a></div>` : ''}
                  <p style="margin:12px 0 0;color:#71717a;font-size:12px;line-height:1.6">This ticket was sold through Tickethalo. Questions about the event${opts.free ? '' : ', rebooking and refunds'} should go to the organiser.${opts.free ? '' : `<br />${escapeHtml(vatNote)}`}</p>
                </div>`
      : ''

    const ticketBlocks = tickets
      .map((ticket, index) => {
        const holder = escapeHtml(ticket.holderName?.trim() || opts.buyer_name || '')
        const label = ticketLabel(ticket, index, tickets.length)
        return `
                <div style="margin-top:${index === 0 ? '26' : '14'}px;border:1px solid #e4e4e7;border-radius:14px;padding:18px">
                  <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                    <tr>
                      <td style="vertical-align:middle">
                        <div style="font-size:12px;color:#71717a;font-weight:700;text-transform:uppercase;letter-spacing:0.08em">${escapeHtml(label)}</div>
                        ${holder ? `<div style="font-size:19px;font-weight:800;color:#18181b;margin-top:4px">${holder}</div>` : ''}
                        <div style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:20px;font-weight:700;letter-spacing:0.12em;color:#18181b;margin-top:8px;word-break:break-all">${escapeHtml(formatTicketCode(ticket.code))}</div>
                      </td>
                      <td style="width:150px;text-align:center;vertical-align:middle">
                        <img src="cid:ticket-qr-${index + 1}" width="132" height="132" alt="Ticket QR code" style="display:block;border:0;width:132px;height:132px;margin:0 auto" />
                      </td>
                    </tr>
                  </table>
                </div>`
      })
      .join('')

    const ticketText = tickets
      .map((ticket, index) => {
        const holder = ticket.holderName?.trim() || opts.buyer_name || ''
        const label = ticketLabel(ticket, index, tickets.length)
        return `${label}${holder ? ` — ${holder}` : ''}\nTicket code: ${formatTicketCode(ticket.code)}\nQR verification: ${ticket.verificationUrl}`
      })
      .join('\n\n')

    return await deliver('ticket_purchase', {
      from: sellerName ? fromWithName(sellerName) : FROM_EMAIL,
      to: opts.email,
      // Spørsmål om arrangementet går til arrangøren — det er det billetten sier.
      replyTo: seller?.support_email?.trim() || REPLY_TO_EMAIL,
      subject,
      attachments,
      text: `Hi ${opts.buyer_name || opts.email}\n\n${opts.free ? 'You\'re on the list.' : 'Thanks for your purchase.'} ${many ? `Here are your ${tickets.length} tickets` : 'Here is your ticket'} for ${opts.show_title}.\n\nDate: ${dateLabel}\nTime: ${opts.show_time || 'Time to be announced'}\nVenue: ${opts.venue_name || 'Venue to be announced'}${opts.venue_address ? `, ${opts.venue_address}` : ''}\n\n${ticketText}\n\nShow the QR code or the ticket code at the door.\n${sellerText}`,
      html: `
        <div style="margin:0;background:#f4f4f5;padding:32px 12px;font-family:Inter,Arial,sans-serif;color:#18181b">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #e4e4e7;border-radius:16px;overflow:hidden">
            <tr>
              <td style="background:#111827;color:#ffffff;padding:28px 30px">
                <div style="font-size:13px;letter-spacing:0.12em;text-transform:uppercase;color:#a7f3d0;font-weight:700">Tickethalo</div>
                <h1 style="margin:10px 0 0;font-size:30px;line-height:1.1;font-weight:800">${many ? `Your tickets are ready` : 'Your ticket is ready'}</h1>
                <p style="margin:10px 0 0;color:#d1d5db;font-size:15px;line-height:1.5">Hi ${displayName}, ${opts.free ? 'you\'re on the list' : 'your payment has been approved'}. Show the ${many ? 'QR codes' : 'QR code'} at the door.</p>
              </td>
            </tr>
            <tr>
              <td style="padding:30px">
                <div style="font-size:13px;color:#71717a;font-weight:700;text-transform:uppercase;letter-spacing:0.08em">Event</div>
                <h2 style="margin:8px 0 20px;font-size:26px;line-height:1.2;color:#18181b">${showTitle}</h2>

                <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                  <tr>
                    <td style="vertical-align:top;padding-right:18px">
                      <div style="font-size:12px;color:#71717a;font-weight:700;text-transform:uppercase;letter-spacing:0.06em">Date</div>
                      <div style="font-size:17px;font-weight:700;color:#18181b">${showDate}</div>
                    </td>
                    <td style="vertical-align:top;padding-right:18px">
                      <div style="font-size:12px;color:#71717a;font-weight:700;text-transform:uppercase;letter-spacing:0.06em">Time</div>
                      <div style="font-size:17px;font-weight:700;color:#18181b">${showTime}</div>
                    </td>
                    <td style="vertical-align:top">
                      <div style="font-size:12px;color:#71717a;font-weight:700;text-transform:uppercase;letter-spacing:0.06em">Venue</div>
                      <div style="font-size:17px;font-weight:700;color:#18181b">${venueName}</div>
                      ${venueAddress ? `<div style="font-size:14px;color:#52525b;margin-top:2px">${venueAddress}</div>` : ''}
                    </td>
                  </tr>
                </table>
${ticketBlocks}

                <p style="margin:22px 0 0;color:#52525b;font-size:14px;line-height:1.6">${many ? 'Each ticket has its own QR code and admits one person.' : 'The QR code and ticket code are personal.'} Bring this email to the entrance and we'll scan ${many ? 'the tickets' : 'the ticket'} and confirm ${many ? 'they are' : 'it is'} valid.</p>
${sellerHtml}
              </td>
            </tr>
          </table>
        </div>
      `,
    })
  } catch (err) {
    // Bare QR-genereringen kan kaste hit; `deliver` kaster aldri.
    const msg = err instanceof Error ? err.message : String(err)
    console.error(`[Email] ticket_purchase to ${opts.email} could not be built: ${msg}`)
    return { success: false, error: msg }
  }
}

/** Ledig sete på en plass med venteliste — til klubben. Se `lib/waitlist.ts`. */
export async function sendWaitlistSpotOpenEmail(opts: Parameters<typeof waitlistSpotOpenTemplate>[0] & {
  email: string
}): Promise<EmailResult> {
  return sendArtistEmail('waitlist_spot_open', opts.email, waitlistSpotOpenTemplate(opts))
}

/** Til klubben: en komiker meldte seg av. Se lib/spot-withdrawal.ts. */
export async function sendSpotWithdrawalEmail(opts: Parameters<typeof spotWithdrawalTemplate>[0] & {
  email: string
}): Promise<EmailResult> {
  return sendArtistEmail('spot_withdrawal', opts.email, spotWithdrawalTemplate(opts))
}
