// Auto-generated types matching the database schema in 001_initial_schema.sql

import type { GigType } from '@/lib/gig-types'

export type Role = 'superadmin' | 'owner' | 'admin' | 'staff' | 'artist'
export type ArtistStatus = 'pending_review' | 'approved' | 'rejected' | 'inactive' | 'flagged'
export type ArtistGender = 'woman' | 'man' | 'non_binary' | 'prefer_not_to_say'
/**
 * Kravet et show stiller. `prefer_not_to_say` finnes bevisst ikke her: det er
 * et ikke-svar, ikke en gruppe man kan booke etter. De komikerne matcher
 * derfor bare krav satt til `any` — se `matchesHardRequirements`.
 */
export type RequirementGender = 'any' | 'woman' | 'man' | 'non_binary'
export type EnergyLevel = 'high' | 'medium' | 'low' | 'uncertain'
/** Standardtypenes nøkler. Se lib/artist-roles.ts og migrasjon 100. */
export type ArtistType = 'konferansier' | 'opener' | 'stand-up' | 'showcase' | 'open mic' | 'headliner'
export type ShowStatus = 'draft' | 'booking' | 'fullbooked' | 'published' | 'completed' | 'cancelled'
/** «uncertain» finnes bare på gamle rader — appen tilbyr det ikke. Migrasjon 109. */
export type RequirementEnergy = 'any' | 'high' | 'medium' | 'low' | 'uncertain'

/** Låst til de tre nivåene i lib/artist-score.ts. */
export type SkillLevel = 1 | 2 | 3 | 4 | 5 | 6
export type RequirementCompensationType = 'fixed' | 'percent'
export type BookingOfferStatus = 'sent' | 'accepted' | 'declined' | 'expired' | 'filled_by_other' | 'cancelled'
/**
 * `auto` = sendt av bookingmotoren. `manual` = bookeren valgte komikeren selv,
 * og motoren trekker ikke tilbudet for å ikke matche plassen. Se migrasjon 050.
 */
export type BookingOfferSource = 'auto' | 'manual'
export type ConfirmedSpotStatus = 'confirmed' | 'cancelled' | 'completed' | 'paid'

/**
 * Kvelden slik klubben så den. `no_show` er avlyst eller ikke møtt opp, og
 * teller som to svake kvelder — se lib/artist-score.ts.
 */
export type PerformanceRating = 'weak' | 'medium' | 'strong' | 'no_show'

/** Hvem som får søke på et shows åpne plasser. Se migrasjon 045. */
export type SubmissionsAudience = 'roster' | 'everyone'
/** Om komikeren fant plassen selv, eller ble invitert til den. */
export type SubmissionSource = 'open_call' | 'invitation'
export type SubmissionStatus =
  | 'pending'
  | 'shortlisted'
  | 'accepted'
  | 'declined'
  | 'withdrawn'
  | 'filled_by_other'
export type OrderStatus = 'pending' | 'paid' | 'failed' | 'refunded' | 'cancelled'
export type TicketStatus = 'valid' | 'used' | 'refunded' | 'cancelled'
/**
 * `creating` = reservert i databasen, Stripe har ikke bekreftet. Resten speiler
 * Stripe-utbetalingen. En utbetaling kan gå fra `paid` til `failed`.
 * Se migrasjon 047.
 */
export type ClubPayoutStatus = 'creating' | 'pending' | 'in_transit' | 'paid' | 'failed' | 'cancelled'
export type ClubPayoutOrigin = 'tickethalo' | 'stripe'
/**
 * Stripe-gebyret belastes plattformkontoen og bokføres fra Stripes gebyrrapport.
 * `pending` = rapporten er ikke hentet ennå (~96 t etter betaling).
 */
export type StripeFeeStatus = 'pending' | 'reconciled' | 'not_applicable'
/** Hvorfor en betalt sesjon ikke ga billetter. Ordren står i refusjonskøen. */
export type OrderCancellationReason = 'sold_out' | 'invalid_show' | 'sales_closed'
export type EmailLogStatus = 'pending' | 'sent' | 'failed'
export type MarketingTaskKey =
  | 'publish_event_page'
  | 'activate_ticket_sales'
  | 'upload_poster'
  | 'create_facebook_event'
  | 'share_facebook_groups'
  | 'send_calendar_partners'
  | 'schedule_email'
export type MarketingDesignFileType = 'image'
export type MarketingDesignKind = 'template' | 'poster'
/** Hvor langt en mal er kommet i oppsettet av bilderuter og tekstfelt. */
export type MarketingLayoutStatus = 'none' | 'draft' | 'confirmed'
/** Lineupen en plakat ble laget for. */
export type PosterLineupSnapshot = Array<{ artist_id: string | null; name: string }>
export type PosterSource = 'ai' | 'upload'
export type MarketingExportFormat =
  | 'facebook_event'
  | 'social_post'
  | 'social_story'
  | 'print_a4'
  | 'print_a3'

/** Merkevarefargene et show markedsføres i. Hex (#rrggbb). */
export type MarketingPalette = {
  primary: string
  secondary: string
  accent: string
}

// ─────────────────────────────────────────────────────────────
// Row types
// ─────────────────────────────────────────────────────────────

export type Club = {
  id: string
  name: string
  slug: string
  description: string | null
  logo_url: string | null
  header_image_url: string | null
  gallery_image_urls: string[]
  /** @deprecated Erstattet av `club_locations` i migrasjon 026. */
  location_name: string | null
  /** @deprecated Erstattet av `club_locations` i migrasjon 026. */
  address_line: string | null
  city: string | null
  /** Hex (#rrggbb) hentet fra logoen ved opplasting. Null = standard Tickethalo-aksent. */
  brand_color: string | null
  /** ISO 3166-1 alpha-2. Landet klubben er registrert i. Se migrasjon 068. */
  country: string
  /** ISO 4217. Standardvaluta for nye show i klubben. */
  currency: string

  // Selgeridentitet. Klubben er selger og arrangør — Tickethalo formidler.
  legal_name: string | null
  org_number: string | null
  support_email: string | null
  /** Adressen komikerne sender honorarfakturaen til. Se migrasjon 038. */
  invoice_email: string | null

  // Stripe Connect. Betalingen opprettes på denne kontoen (direct charge).
  stripe_account_id: string | null
  charges_enabled: boolean
  payouts_enabled: boolean
  onboarding_completed_at: string | null
  requirements_due: unknown | null

  /** Formidlingsprovisjon i basispunkter. 1000 = 10 %. */
  platform_fee_bps: number
  /** 0 = provisjonen er unntatt etter mval. § 3-7. */
  commission_vat_bps: number
  /** Moms på billettsalget, regnet ut av prisen. 0 i Norge, 2500 i Danmark, 600 i Sverige. */
  ticket_vat_bps: number
  /** Dager etter showdato før utbetaling frigis. */
  payout_hold_days: number
  /** Komikernes samlede andel av klubbens netto på et show. 9000 = 90 %. */
  artist_share_bps: number
  /**
   * Dager før showet lineupen skal være klar. Null = plattformens standard
   * i `booking_scoring_config`. Se lib/booking-settings.ts.
   */
  lineup_deadline_days: number | null
  /**
   * Utbetalingsplanen fra Stripe Balance Settings. Må være `manual` før
   * klubben kan selge. Null = ikke sjekket ennå. Se migrasjon 047.
   */
  payout_schedule_interval: string | null
  payout_schedule_checked_at: string | null
  /** Klubben la bort oppstartsguiden. Null = vises så lenge noe gjenstår. Se migrasjon 072. */
  setup_guide_dismissed_at: string | null
  /** Påminnelsen til lineupen 5 dager før, på show som ikke har tatt stilling selv. Se migrasjon 081. */
  lineup_reminder_default: boolean
  /** Klubbens kontakt for lineupen. Null = `support_email`. Se migrasjon 092. */
  contact_email: string | null
  /** Landskode og nummer, bare sifre (4791234567). Se lib/whatsapp.ts. */
  contact_phone: string | null

  created_at: string
  updated_at: string
}

export type ClubLocation = {
  id: string
  club_id: string
  name: string
  address_line: string | null
  sort_order: number
  created_at: string
  updated_at: string
}

export type CitySubscriber = {
  id: string
  email: string
  /** Bynavn, eller 'alle' når besøkende ikke hadde filtrert på en by. */
  city: string
  source: string | null
  created_at: string
}

/** Status på en betasøknad fra en klubb. Se migrasjon 036. */
export type ClubBetaRequestStatus = 'new' | 'contacted' | 'approved' | 'declined'

export type ClubBetaRequest = {
  id: string
  club_name: string
  /** Alltid lowercase — unique-nøkkelen i databasen hviler på det. */
  email: string
  /** Hvilken knapp på /admin-app/login søknaden kom fra. */
  source: string | null
  status: ClubBetaRequestStatus
  note: string | null
  /** Klubben som ble opprettet fra søknaden. Se migrasjon 071. */
  club_id: string | null
  created_at: string
  updated_at: string
}

/** Hvor et fakturagrunnlag står. Se migrasjon 038. */
export type ArtistFeeInvoiceStatus = 'issued' | 'received' | 'approved' | 'paid' | 'rejected'

/**
 * Fakturagrunnlaget som er sendt til en komiker — beløpet Tickethalo har bedt
 * om, og sporet en innkommende faktura kontrolleres mot. Se `lib/fee-invoices.ts`.
 */
export type ArtistFeeInvoice = {
  id: string
  /** «TH-2608-K7QP3M». Må stå på fakturaen. */
  reference: string
  /** Hemmeligheten i lenken til /fee/[token]. Ikke ment å leses opp. */
  token: string
  spot_id: string
  show_id: string
  artist_id: string
  club_id: string | null
  /** Minste valutaenhet. Det eneste beløpet som skal betales på referansen. */
  amount: number
  currency: string
  /** Avtalen slik den sto da beløpet ble regnet ut. */
  agreement: string | null
  /** Kontoen slik den sto da grunnlaget gikk ut — fasiten ved kontroll. */
  bank_account_number: string | null
  artist_email: string | null
  status: ArtistFeeInvoiceStatus
  issued_at: string
  /** Sist grunnlaget gikk ut på epost. Null = bare førstegangsutsendelsen. */
  last_sent_at: string | null
  /** Antall utsendelser. Over 1 betyr at noen har purret. */
  send_count: number
  received_at: string | null
  approved_at: string | null
  paid_at: string | null
  handled_by: string | null
  note: string | null
  created_at: string
  updated_at: string
}

/**
 * Koblingen mellom klubb og komiker, og klubbens egen vurdering av hen.
 *
 * Roller, energi, notater og flagg ligger her og ikke på `artists`: det er
 * klubbens mening, ikke et faktum om personen. To klubber har lov til å
 * mene ulikt. Se migrasjon 043.
 */
export type ClubArtist = {
  id: string
  club_id: string
  artist_id: string
  created_at: string
  /**
   * Rollene *denne* klubben booker hen i: nøkkelen for en standardtype, navnet
   * for klubbens egen type (`clubRoleValues`). Komikerens egen: `Artist.category`.
   */
  category: string[] | null
  admin_energy_level: EnergyLevel | null
  admin_notes: string | null
  /** Snittet av klubbens egne vurderinger, 0–10. Se lib/artist-reviews.ts. */
  score: number
  /** Klubbens eget valg av nivå. Null = Auto, følger scoren. Se migrasjon 098 og `effectiveSkillLevel`. */
  skill_override: SkillLevel | null
  /** Komikeren la seg selv til via klubbens invitasjonslenke. Se migrasjon 095. */
  joined_via_invite: boolean
  /** Fast komiker eller gjest. Gjester auto-bookes bare der de har søkt. Se migrasjon 103. */
  booking_type: ClubBookingType
}

export type ClubBookingType = 'regular' | 'guest'

/** Klubbens invitasjonslenke for komikere. Se migrasjon 095 og lib/club-invite.ts. */
export type ClubArtistInvite = {
  club_id: string
  token: string
  created_at: string
}

export type ClubMembership = {
  id: string
  club_id: string
  profile_id: string
  created_at: string
}

export type Profile = {
  id: string
  auth_user_id: string
  email: string
  full_name: string | null
  role: Role
  created_at: string
  updated_at: string
}

export type Artist = {
  id: string
  auth_user_id: string | null
  /**
   * Komikerens egen innlogging da profilen ble koblet til en klubbinnlogging.
   * Den er sperret så lenge koblingen står, og får profilen tilbake ved
   * «Disconnect». Se `lib/comedian-link.ts`.
   */
  linked_from_auth_user_id?: string | null
  full_name: string
  stage_name: string | null
  email: string
  phone: string | null
  /**
   * WhatsApp-nummeret med landskode, bare sifre. Finnes bare med samtykke
   * (`whatsapp_consent_at`): klubber som booker komikeren ser det, og
   * lineupen på show hen er vert for. Se lib/whatsapp.ts.
   */
  whatsapp_number: string | null
  whatsapp_consent_at: string | null
  profile_image_url: string | null
  bio: string | null
  category: ArtistType[] | null
  city: string | null
  /** ISO 3166-1 alpha-2. */
  country: string | null
  /** ISO 639-1-koder. */
  languages: string[] | null
  social_links: Record<string, string> | null
  gender: ArtistGender | null
  /** Kontonummeret honoraret utbetales til. Ført av komikeren selv. */
  bank_account_number: string | null
  status: ArtistStatus
  /** Utgått (migrasjon 061). Scoren er per klubb: `ClubArtist.score`. */
  admin_score: number | null
  admin_energy_level: EnergyLevel | null
  admin_notes: string | null
  is_flagged: boolean
  flag_reason: string | null
  flagged_at: string | null
  created_at: string
  updated_at: string
}

/**
 * En dag komikeren ikke kan. Et hardt krav: motoren sender aldri tilbud på
 * datoen. Erstattet «tre ledige datoer» i migrasjon 054.
 */
export type ArtistUnavailableDate = {
  id: string
  artist_id: string
  unavailable_date: string
  created_at: string
}

export type Show = {
  recurring?: boolean
  id: string
  title: string
  slug: string
  description: string | null
  date: string
  start_time: string | null
  end_time: string | null
  venue_name: string | null
  venue_address: string | null
  /** Lokasjonen fra My club showet er lenket til. Se migrasjon 060 og `lib/show-venue.ts`. */
  club_location_id: string | null
  /** Taket for hele showet (salen). Hver billettype kan ha sitt eget i tillegg. */
  capacity: number | null
  /**
   * Avledet «fra»-pris: laveste pris kjøperen betaler blant aktive offentlige
   * billettyper. Skrives av en trigger (migrasjon 073) — ikke sett den selv.
   */
  ticket_price: number | null
  currency: string
  ticket_url: string | null
  poster_url: string | null
  /** Hvor `poster_url` kom fra. Null = ingen plakat. */
  poster_source: PosterSource | null
  /** Av som standard — AI-plakaten lages bare når klubben skrur den på. */
  auto_poster_enabled: boolean
  /** Merkevarefargene plakaten og eksportene bruker. Null = arv fra klubben. */
  marketing_palette: MarketingPalette | null
  selected_marketing_design_id: string | null
  /** AI-bakgrunnen til plakaten uten mal. Gjenbrukes når bare lineupen endres. */
  poster_background_url: string | null
  poster_background_path: string | null
  status: ShowStatus
  /** Hvem som kan søke på plassene showet har åpnet. Se `ShowRequirement`. */
  submissions_audience: SubmissionsAudience
  /** Siste tidspunkt en søknad kan sendes. Null = ingen frist satt. */
  submissions_close_at: string | null
  /** Type gig — Paid / Unpaid / Bringer / Stayer. Tom = ikke satt. Se `lib/gig-types.ts`. */
  gig_types: GigType[]
  stripe_product_id: string | null
  stripe_price_id: string | null
  is_template: boolean
  published_at: string | null
  /** Når klubben fikk «Line-up is booked – Publish?». Null = ikke varslet for gjeldende lineup. */
  lineup_full_notified_at: string | null
  /** Påminnelsen 5 dager før. Null = følg `Club.lineup_reminder_default`. Se lib/lineup-reminders.ts. */
  lineup_reminder_enabled: boolean | null
  /**
   * Søkerne foreslås til plassene som passer profilen deres, og plassene som
   * er åpne for søknader tas med i forslaget. Se migrasjon 101.
   */
  suggest_from_submissions: boolean
  /** Når lineupen skal være på plass, `HH:MM:SS`. Står i påminnelsen. */
  lineup_arrival_time: string | null
  /** Endringer lineupen ikke har fått beskjed om. Se lib/lineup-changes.ts. */
  lineup_change_notice: LineupChangeNotice | null
  /** Siste invitasjonslenke til gruppechatten (chat.whatsapp.com). */
  lineup_group_link: string | null
  club_id: string | null
  /** Satt = bookeren har stengt billettsalget. Showet er fortsatt synlig. */
  ticket_sales_closed_at: string | null
  ticket_sales_closed_by: string | null
  /** Motoren sender ingen nye tilbud før dette. Ti minutter etter Start booking. Migrasjon 108. */
  offers_hold_until: string | null
  /** Satt = slettet, men arkivert fordi showet har salgshistorikk. Se `delete_show`. */
  deleted_at: string | null
  deleted_by: string | null
  created_at: string
  updated_at: string
}

export type ShowMarketingDesign = {
  id: string
  /** Null = mal i klubbens bibliotek, ikke knyttet til ett show. */
  show_id: string | null
  club_id: string | null
  kind: MarketingDesignKind
  /** Antall bilderuter i malen. 0 = ukjent. */
  slot_count: number
  width: number | null
  height: number | null
  label: string | null
  file_url: string
  file_path: string
  file_name: string
  mime_type: string
  file_type: MarketingDesignFileType
  file_size: number | null
  /** Bare for `kind: 'poster'`. */
  source: PosterSource | null
  lineup_snapshot: PosterLineupSnapshot | null
  /** Bare for `kind: 'template'`. Formen er `PosterLayout` i lib/poster/layout.ts. */
  poster_layout: unknown | null
  layout_status: MarketingLayoutStatus
  plate_url: string | null
  plate_path: string | null
  created_at: string
  updated_at: string
}

/**
 * Én bilderute i den valgte malen, koblet til bookingen som skal fylle den.
 * `image_url` overstyrer artistens profilbilde når klubben har lastet opp
 * et bedre pressebilde til akkurat denne plakaten.
 */
export type ShowMarketingSlot = {
  id: string
  show_id: string
  slot_index: number
  role_label: string | null
  artist_id: string | null
  image_url: string | null
  image_path: string | null
  created_at: string
  updated_at: string
}

export type ShowMarketingExport = {
  id: string
  show_id: string
  format: MarketingExportFormat
  file_url: string
  file_path: string
  width: number
  height: number
  /** Plakaten filen ble laget av. Ulik `shows.poster_url` = utdatert eksport. */
  source_poster_url: string | null
  created_at: string
  updated_at: string
}

export type ShowRequirement = {
  id: string
  show_id: string
  role_name: string
  quantity: number
  lineup_position: number
  energy_level: RequirementEnergy
  required_gender: RequirementGender
  /**
   * Minste skill level komikeren må ha for plassen, avledet av klubbens
   * score (`skillLevelFromScore` i lib/artist-score.ts). Null = alle.
   */
  min_skill: SkillLevel | null
  /**
   * Plassen tar imot søknader fra komikere. Uavhengig av rollens øvrige
   * krav — men en åpen plass holdes utenfor bookingautomatikken, se
   * `bookShow()` i lib/actions/booking.ts.
   */
  submissions_open: boolean
  /**
   * Når bookingmotoren begynte å jobbe på plassen. Styrer bølgen: dag 1 gir
   * to tilbud per ledig sete, dag 2 fire, opp til taket. Null = motoren
   * rører den ikke. Se lib/booking-schedule.ts.
   */
  auto_started_at: string | null
  /**
   * Bookeren tok en komiker ut, og plassen venter på at hen velger: plukke
   * selv eller «Auto-book new». Satt = motoren rører den ikke.
   */
  rebook_paused_at: string | null
  /** Bookeren har låst plassen («Lock spot»). Auto-bookeren rører den ikke. Migrasjon 108. */
  locked: boolean
  /** Minutter på scenen. Null = ikke satt. Se `formatDuration` i lib/spot-duration.ts. */
  duration_minutes: number | null
  compensation_type: RequirementCompensationType | null
  compensation_amount: number | null
  compensation_percent: number | null
  created_at: string
  updated_at: string
}

/**
 * Komikeren har meldt seg på en åpen lineup-plass.
 *
 * Ikke et tilbud: ingenting er booket før bookeren godtar, og da er det
 * et vanlig `BookingOffer` som går ut. `booking_offer_id` peker på det.
 */
export type ShowSubmission = {
  id: string
  show_id: string
  /** Plassen klubben valgte da søknaden ble godtatt. Null så lenge den venter. */
  show_requirement_id: string | null
  artist_id: string
  source: SubmissionSource
  invitation_id: string | null
  status: SubmissionStatus
  /** Komikerens egen setning til bookeren. Valgfri — ett klikk holder. */
  message: string | null
  /** Tilbudet søknaden ble. Null så lenge den ikke er godtatt. */
  booking_offer_id: string | null
  responded_at: string | null
  created_at: string
  updated_at: string
}

/** Klubbens invitasjon til en av sine egne om å søke på et show. */
export type ShowSubmissionInvitation = {
  id: string
  show_id: string
  artist_id: string
  /** Lar komikeren søke uten portalkonto — `artists.auth_user_id` er nullbar. */
  token: string
  sent_at: string | null
  opened_at: string | null
  created_at: string
  updated_at: string
}

export type BookingOffer = {
  id: string
  show_id: string
  artist_id: string
  show_requirement_id: string
  token: string
  status: BookingOfferStatus
  source: BookingOfferSource
  auto_sent_requirement_id: string | null
  fee_amount: number | null
  currency: string
  sent_at: string | null
  responded_at: string | null
  expires_at: string | null
  /** Når påminnelsen om fristen gikk. Null = ikke sendt. Én gang per tilbud. */
  reminded_at: string | null
  created_at: string
  updated_at: string
}

export type ConfirmedSpot = {
  id: string
  show_id: string
  artist_id: string
  show_requirement_id: string
  booking_offer_id: string | null
  fee_amount: number | null
  currency: string
  status: ConfirmedSpotStatus
  /** Satt når honorar-eposten gikk ut. Se `lib/artist-fees.ts`. */
  fee_email_sent_at: string | null
  /** Når påminnelsen 5 dager før gikk til plassen. Settes før sending. */
  lineup_reminder_sent_at: string | null
  confirmed_at: string | null
  cancelled_at: string | null
  created_at: string
  updated_at: string
}

export type Customer = {
  id: string
  email: string
  name: string | null
  phone: string | null
  marketing_consent: boolean
  stripe_customer_id: string | null
  created_at: string
  updated_at: string
}

export type Order = {
  id: string
  show_id: string | null
  customer_id: string | null
  stripe_checkout_session_id: string | null
  stripe_payment_intent_id: string | null
  stripe_customer_id: string | null
  amount_total: number | null
  currency: string
  status: OrderStatus
  buyer_email: string | null
  buyer_name: string | null

  // Hovedbok. Klubben eier billettinntekten; Tickethalos eneste inntekt er
  // `platform_fee_amount`. Se migrasjon 032.
  club_id: string | null
  stripe_connected_account_id: string | null
  stripe_charge_id: string | null
  stripe_application_fee_id: string | null
  gross_amount: number | null
  platform_fee_amount: number | null
  /** gross − provisjon. Stripe-gebyret betales av Tickethalo og trekkes ikke herfra. */
  club_net_amount: number | null
  /** Momsen i `gross_amount`, låst ved kjøpet. Null før migrasjon 068 = 0. Trekkes fra honorargrunnlaget. */
  ticket_vat_amount: number | null
  /** Stripes behandlingsgebyr inkl. mva, belastet plattformkontoen. */
  stripe_fee_amount: number | null
  stripe_fee_tax_amount: number | null
  stripe_fee_status: StripeFeeStatus
  stripe_fee_reconciled_at: string | null
  payment_method_type: string | null
  /** Kumulativt refundert beløp. `status` blir `refunded` først ved full refusjon. */
  refunded_amount: number
  application_fee_refunded_amount: number
  cancellation_reason: OrderCancellationReason | null
  /** Stripe-disputtens status. Åpen disputt = kan ikke refunderes, blokkerer sletting. */
  dispute_status: string | null
  disputed_at: string | null
  /** Klubbens netto tap på disputter (trukket + gebyr − tilbakeført). */
  dispute_net_amount: number
  /** Siste refusjons status hos Stripe. pending/requires_action blokkerer sletting. */
  refund_status: string | null
  /** Refusjonsforsøk som har feilet eller blitt reversert av Stripe. */
  refund_attempts: number
  last_refund_attempt_at: string | null
  last_refund_error: string | null
  refunded_at: string | null
  refund_reason: string | null
  /** Når billett-e-posten gikk ut. Tom på en ordre med billetter = skal sendes. */
  ticket_email_sent_at: string | null
  /** Telefonen kjøperen oppga hos Stripe. Se migrasjon 073. */
  buyer_phone: string | null
  /** Kjøperen vil ha e-post om nye show fra klubben (`club_id`). Av som standard. */
  marketing_opt_in: boolean
  marketing_opt_in_at: string | null
  /** Kjøperen vil se klubbens annonser på Facebook og Instagram. Bare sammen med `marketing_opt_in`. Se 090. */
  ads_opt_in: boolean
  ads_opt_in_at: string | null

  created_at: string
  updated_at: string
}

export type TicketSalesEndMode = 'event_start' | 'event_end' | 'days_before' | 'custom'

/** En billettype på et show. Se migrasjon 073 og lib/ticket-types.ts. */
export type ShowTicketType = {
  id: string
  show_id: string
  name: string
  /** Full pris i minste valutaenhet. 0 = gratis. */
  price: number
  /** Rabatt i basispunkter: 2500 = 25 %. */
  discount_bps: number
  /** Generert: det kjøperen betaler, `price` minus rabatten. */
  unit_amount: number
  /** Hvor mange av typen som kan selges. Null = bare showets kapasitet. */
  quantity: number | null
  /** Låser typen opp. Store bokstaver. Null = offentlig. Aldri til nettleseren. */
  promo_code: string | null
  sales_end_mode: TicketSalesEndMode
  sales_end_days: number | null
  sales_end_at: string | null
  position: number
  stripe_product_id: string | null
  archived_at: string | null
  created_at: string
  updated_at: string
}

/** En linje i en ordre, låst ved kjøpet. */
export type OrderItem = {
  id: string
  order_id: string
  ticket_type_id: string | null
  type_name: string
  quantity: number
  unit_amount: number
  platform_fee_amount: number | null
  created_at: string
}

export type ClubPayout = {
  id: string
  club_id: string
  amount: number
  currency: string
  stripe_payout_id: string | null
  period_start: string | null
  period_end: string | null
  status: ClubPayoutStatus
  origin: ClubPayoutOrigin
  stripe_account_id: string | null
  arrival_date: string | null
  failure_code: string | null
  failure_reason: string | null
  failed_at: string | null
  cancelled_at: string | null
  status_synced_at: string | null
  created_at: string
  updated_at: string
  paid_at: string | null
}

/** Speil av Tickethalos egne Stripe-balansetransaksjoner. Se migrasjon 047. */
export type PlatformBalanceTransaction = {
  id: string
  /** Testdata og ekte penger holdes adskilt. */
  livemode: boolean
  type: string
  reporting_category: string
  amount: number
  fee: number
  net: number
  currency: string
  source_id: string | null
  description: string | null
  connected_account_id: string | null
  charge_id: string | null
  created_at_stripe: string
  available_on: string | null
  synced_at: string
}

/** Én gebyrlinje fra Stripes Fees report. */
export type StripeFeeEntry = {
  id: string
  livemode: boolean
  row_key: string
  report_run_id: string
  balance_transaction_id: string | null
  fee_transaction_id: string | null
  incurred_by: string | null
  incurred_by_type: string | null
  incurred_at: string | null
  order_id: string | null
  amount: number
  tax_amount: number
  currency: string
  product: string | null
  feature_name: string | null
  fee_description: string | null
  created_at: string
}

export type StripeFeeReportRunStatus = 'pending' | 'processed' | 'failed'

export type StripeFeeReportRun = {
  id: string
  livemode: boolean
  report_run_id: string
  report_type: string
  interval_start: string
  interval_end: string
  status: StripeFeeReportRunStatus
  error: string | null
  row_count: number | null
  processed_at: string | null
  created_at: string
  updated_at: string
}

export type ClubSettlement = {
  id: string
  club_id: string
  period_start: string
  period_end: string
  gross_amount: number
  commission_amount: number
  commission_vat_amount: number
  refunded_amount: number
  net_amount: number
  currency: string
  document_number: string | null
  issued_at: string | null
  created_at: string
  updated_at: string
}

export type Ticket = {
  id: string
  show_id: string
  order_id: string
  customer_id: string | null
  ticket_code: string
  status: TicketStatus
  /** Navnet billetten gjelder. Null for billetter kjøpt før migrasjon 036. */
  holder_name: string | null
  /** Typen billetten ble solgt som. Se migrasjon 073. */
  ticket_type_id: string | null
  /** Det kjøperen betalte for billetten, etter rabatt. */
  unit_amount: number | null
  checked_in_at: string | null
  created_at: string
  updated_at: string
}

/** En feil appen selv meldte fra om. Se lib/error-log.ts og migrasjon 069. */
export type AppError = {
  id: string
  scope: string
  message: string
  stack: string | null
  context: Record<string, unknown>
  /** Like feil som venter samles på én rad. Se migrasjon 070. */
  fingerprint: string | null
  occurrences: number
  last_seen_at: string
  resolved_at: string | null
  resolved_by: string | null
  created_at: string
}

export type EmailLog = {
  id: string
  recipient_email: string
  subject: string | null
  template_name: string | null
  resend_email_id: string | null
  status: EmailLogStatus
  error_message: string | null
  payload: unknown | null
  created_at: string
  sent_at: string | null
}

/** Hvor en kontakt sa ja: avkrysning i checkout, CSV-import, eller (reservert) påmeldingsskjema. */
export type ClubContactSource = 'purchase' | 'import' | 'signup'

/** Hvor annonsesamtykket kom fra: avkrysning i checkout eller CSV-import med klubbens bekreftelse. */
export type ClubContactAdsSource = 'purchase' | 'import'

/** Klubbens e-postliste. Se migrasjon 077. Kan få e-post når `unsubscribed_at` er null. */
export type ClubContact = {
  id: string
  club_id: string
  /** Alltid små bokstaver. */
  email: string
  name: string | null
  phone: string | null
  source: ClubContactSource
  consent_at: string
  consent_text: string | null
  consent_order_id: string | null
  consent_import_id: string | null
  last_show_id: string | null
  last_purchase_at: string | null
  unsubscribed_at: string | null
  unsubscribe_token: string
  /** Sa ja til annonser fra klubben på Facebook og Instagram. Se migrasjon 090 og `isAdsAudience`. */
  ads_consent_at: string | null
  ads_consent_source: ClubContactAdsSource | null
  ads_consent_text: string | null
  ads_consent_order_id: string | null
  ads_consent_import_id: string | null
  ads_withdrawn_at: string | null
  created_at: string
  updated_at: string
}

export type ClubContactImport = {
  id: string
  club_id: string
  imported_by: string | null
  file_name: string | null
  consent_statement: string
  /** Klubbens bekreftelse av annonsesamtykke. Null: ikke bekreftet. */
  ads_consent_statement: string | null
  rows_total: number
  added: number
  updated: number
  skipped: number
  created_at: string
}

export type ClubContactExportKind = 'contacts' | 'meta'

/** Én nedlasting av kontaktlista. Se migrasjon 090. */
export type ClubContactExport = {
  id: string
  club_id: string
  exported_by: string | null
  kind: ClubContactExportKind
  filter: string | null
  row_count: number
  created_at: string
}

export type EmailCampaignStatus = 'sending' | 'sent' | 'failed'
export type EmailCampaignRecipientStatus = 'pending' | 'sent' | 'failed'

/** Én utsendelse til mange. Se migrasjon 078 og lib/email/bulk.ts. */
export type EmailCampaign = {
  id: string
  club_id: string
  show_id: string | null
  /** 'show_promo' = «Send e-mail about show». */
  kind: string
  subject: string
  body: string
  created_by: string | null
  status: EmailCampaignStatus
  recipient_count: number
  sent_count: number
  failed_count: number
  created_at: string
  completed_at: string | null
}

export type EmailCampaignRecipient = {
  campaign_id: string
  email: string
  contact_id: string | null
  name: string | null
  unsubscribe_url: string | null
  status: EmailCampaignRecipientStatus
  resend_id: string | null
  error: string | null
  sent_at: string | null
}

/** Feltene endringsdyttet følger. Se lib/lineup-changes.ts. */
export type LineupChangeField = 'date' | 'start_time' | 'venue'
export type LineupChangeNotice = Partial<Record<LineupChangeField, { from: string | null; to: string | null }>>

export type LineupMessageKind = 'message' | 'reminder' | 'group_invite'

/** En melding fra klubben til lineupen. Se migrasjon 081. */
export type LineupMessage = {
  id: string
  show_id: string
  club_id: string
  kind: LineupMessageKind
  subject: string
  body: string
  group_link: string | null
  sent_by: string | null
  /** Null = sendt automatisk. */
  sender_name: string | null
  campaign_id: string | null
  recipient_count: number
  created_at: string
}

export type LineupMessageRecipient = {
  message_id: string
  artist_id: string
  email: string
  /** Åpnet i komikerportalen. */
  read_at: string | null
}

export type MarketingTask = {
  id: string
  show_id: string
  task_key: MarketingTaskKey | null
  label: string | null
  is_completed: boolean
  created_at: string
  updated_at: string
}

/**
 * Innstillingene bookingmotoren kjører på. Én rad, `id = 'default'`.
 * Redigeres av superadmin; grensene står i lib/booking-settings.ts.
 */
export type BookingScoringConfig = {
  id: string
  quality_weight: number
  rotation_penalty: number
  rotation_window_days: number
  conflict_window_hours: number
  offers_per_day: number
  offers_per_slot: number
  offer_response_days: number
  late_offer_response_hours: number
  rush_days: number
  reminder_hours: number
  lineup_deadline_days: number
  max_open_offers_per_comedian: number
  updated_at: string
}

/** Klubbens vurdering av én komiker etter én kveld. Én per bekreftet plass. */
export type ArtistPerformanceReview = {
  id: string
  confirmed_spot_id: string
  artist_id: string
  show_id: string
  club_id: string | null
  rating: PerformanceRating
  notes: string | null
  reviewed_by: string | null
  created_at: string
  updated_at: string
}

/**
 * Komikerens score på tvers av klubbene (migrasjon 075). Bare superadmin kan
 * lese den, og bookingen bruker den ikke — se `globalScore` i lib/artist-score.ts.
 */
export type ArtistGlobalScore = {
  artist_id: string
  /** Null = ingen klubb har vurdert komikeren. */
  score: number | null
  review_count: number
  club_count: number
  updated_at: string
}

/** Bookerens rekkefølge per lineup-plass (migrasjon 076). Se `spotOrder`. */
export type ShowRequirementQueueRow = {
  show_requirement_id: string
  artist_id: string
  /** 1 = spørres først. */
  position: number
  /** Tatt ut av bookeren: får aldri tilbud på plassen. */
  removed: boolean
  updated_at: string
}

export type ShowArtistBookingExclusion = {
  id: string
  show_id: string
  artist_id: string
  reason: string | null
  created_at: string
}

/** En komiker som meldte seg av en bekreftet plass — se migrasjon 106. */
export type SpotWithdrawalDecision = 'rebook' | 'keep'

export type SpotWithdrawal = {
  id: string
  confirmed_spot_id: string
  show_id: string
  show_requirement_id: string | null
  artist_id: string
  token: string
  reason: string | null
  decision: SpotWithdrawalDecision | null
  decided_at: string | null
  created_at: string
}

// ─────────────────────────────────────────────────────────────
// Supabase Database generic type (supabase-js v2 format)
// Fields with DB defaults are optional in Insert, all optional in Update.
// ─────────────────────────────────────────────────────────────
export type Database = {
  public: {
    Tables: {
      booker_notices: {
        Row: { show_id: string; profile_id: string; notice_key: string; dismissed: boolean; sent_at: string | null; claimed_at: string | null }
        Insert: { show_id: string; profile_id: string; notice_key: string; dismissed?: boolean; sent_at?: string | null; claimed_at?: string | null }
        Update: { dismissed?: boolean; sent_at?: string | null; claimed_at?: string | null }
        Relationships: []
      }
      profiles: {
        Row: Profile
        Insert: {
          id?: string
          auth_user_id: string
          email: string
          full_name?: string | null
          role?: Role
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Profile>
        Relationships: []
      }
      artists: {
        Row: Artist
        Insert: {
          id?: string
          auth_user_id?: string | null
          linked_from_auth_user_id?: string | null
          full_name: string
          stage_name?: string | null
          email: string
          phone?: string | null
          whatsapp_number?: string | null
          whatsapp_consent_at?: string | null
          profile_image_url?: string | null
          bio?: string | null
          category?: ArtistType[] | null
          city?: string | null
          country?: string | null
          languages?: string[] | null
          gender?: ArtistGender | null
          social_links?: Record<string, string> | null
          bank_account_number?: string | null
          status?: ArtistStatus
          admin_score?: number | null
          admin_energy_level?: EnergyLevel | null
          admin_notes?: string | null
          is_flagged?: boolean
          flag_reason?: string | null
          flagged_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Artist>
        Relationships: []
      }
      club_artists: {
        Row: ClubArtist
        Insert: {
          id?: string
          club_id: string
          artist_id: string
          created_at?: string
          category?: string[] | null
          admin_energy_level?: EnergyLevel | null
          admin_notes?: string | null
          score?: number
          skill_override?: SkillLevel | null
          joined_via_invite?: boolean
        }
        Update: Partial<ClubArtist>
        Relationships: []
      }
      club_spot_types: {
        Row: {
          id: string
          club_id: string
          standard_key: ArtistType | null
          name: string
          position: number
          active: boolean
          is_unpaid: boolean
          default_compensation_percent: number | null
          created_at: string
        }
        Insert: {
          id?: string
          club_id: string
          standard_key?: ArtistType | null
          name: string
          position?: number
          active?: boolean
          is_unpaid?: boolean
          default_compensation_percent?: number | null
          created_at?: string
        }
        Update: Partial<{
          standard_key: ArtistType | null
          name: string
          position: number
          active: boolean
          is_unpaid: boolean
          default_compensation_percent: number | null
        }>
        Relationships: []
      }
      club_artist_invites: {
        Row: ClubArtistInvite
        Insert: {
          club_id: string
          token: string
          created_at?: string
        }
        Update: Partial<ClubArtistInvite>
        Relationships: []
      }
      artist_unavailable_dates: {
        Row: ArtistUnavailableDate
        Insert: {
          id?: string
          artist_id: string
          unavailable_date: string
          created_at?: string
        }
        Update: Partial<ArtistUnavailableDate>
        Relationships: []
      }
      club_contacts: {
        Row: ClubContact
        Insert: {
          id?: string
          club_id: string
          email: string
          name?: string | null
          phone?: string | null
          source: ClubContactSource
          consent_at: string
          consent_text?: string | null
          consent_order_id?: string | null
          consent_import_id?: string | null
          last_show_id?: string | null
          last_purchase_at?: string | null
          unsubscribed_at?: string | null
          unsubscribe_token?: string
          ads_consent_at?: string | null
          ads_consent_source?: ClubContactAdsSource | null
          ads_consent_text?: string | null
          ads_consent_order_id?: string | null
          ads_consent_import_id?: string | null
          ads_withdrawn_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<ClubContact>
        Relationships: []
      }
      club_contact_imports: {
        Row: ClubContactImport
        Insert: {
          id?: string
          club_id: string
          imported_by?: string | null
          file_name?: string | null
          consent_statement: string
          ads_consent_statement?: string | null
          rows_total?: number
          added?: number
          updated?: number
          skipped?: number
          created_at?: string
        }
        Update: Partial<ClubContactImport>
        Relationships: []
      }
      club_contact_exports: {
        Row: ClubContactExport
        Insert: {
          id?: string
          club_id: string
          exported_by?: string | null
          kind: ClubContactExportKind
          filter?: string | null
          row_count?: number
          created_at?: string
        }
        Update: Partial<ClubContactExport>
        Relationships: []
      }
      email_campaigns: {
        Row: EmailCampaign
        Insert: {
          id?: string
          club_id: string
          show_id?: string | null
          kind: string
          subject: string
          body: string
          created_by?: string | null
          status?: EmailCampaignStatus
          recipient_count?: number
          sent_count?: number
          failed_count?: number
          created_at?: string
          completed_at?: string | null
        }
        Update: Partial<EmailCampaign>
        Relationships: []
      }
      email_campaign_recipients: {
        Row: EmailCampaignRecipient
        Insert: {
          campaign_id: string
          email: string
          contact_id?: string | null
          name?: string | null
          unsubscribe_url?: string | null
          status?: EmailCampaignRecipientStatus
          resend_id?: string | null
          error?: string | null
          sent_at?: string | null
        }
        Update: Partial<EmailCampaignRecipient>
        Relationships: []
      }
      lineup_messages: {
        Row: LineupMessage
        Insert: {
          id?: string
          show_id: string
          club_id: string
          kind: LineupMessageKind
          subject: string
          body: string
          group_link?: string | null
          sent_by?: string | null
          sender_name?: string | null
          campaign_id?: string | null
          recipient_count?: number
          created_at?: string
        }
        Update: Partial<LineupMessage>
        Relationships: []
      }
      lineup_message_recipients: {
        Row: LineupMessageRecipient
        Insert: {
          message_id: string
          artist_id: string
          email: string
          read_at?: string | null
        }
        Update: Partial<LineupMessageRecipient>
        Relationships: []
      }
      show_requirement_queue: {
        Row: ShowRequirementQueueRow
        Insert: {
          show_requirement_id: string
          artist_id: string
          position: number
          removed?: boolean
          updated_at?: string
        }
        Update: Partial<ShowRequirementQueueRow>
        Relationships: []
      }
      artist_global_scores: {
        Row: ArtistGlobalScore
        Insert: {
          artist_id: string
          score?: number | null
          review_count?: number
          club_count?: number
          updated_at?: string
        }
        Update: Partial<ArtistGlobalScore>
        Relationships: []
      }
      artist_performance_reviews: {
        Row: ArtistPerformanceReview
        Insert: {
          id?: string
          confirmed_spot_id: string
          artist_id: string
          show_id: string
          club_id?: string | null
          rating: PerformanceRating
          notes?: string | null
          reviewed_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<ArtistPerformanceReview>
        Relationships: []
      }
      shows: {
        Row: Show
        Insert: {
          recurring?: boolean
          id?: string
          title: string
          slug: string
          description?: string | null
          date: string
          start_time?: string | null
          end_time?: string | null
          venue_name?: string | null
          venue_address?: string | null
          club_location_id?: string | null
          capacity?: number | null
          ticket_price?: number | null
          currency?: string
          ticket_url?: string | null
          poster_url?: string | null
          poster_source?: PosterSource | null
          auto_poster_enabled?: boolean
          marketing_palette?: MarketingPalette | null
          selected_marketing_design_id?: string | null
          poster_background_url?: string | null
          poster_background_path?: string | null
          status?: ShowStatus
          submissions_audience?: SubmissionsAudience
          submissions_close_at?: string | null
          gig_types?: GigType[]
          stripe_product_id?: string | null
          stripe_price_id?: string | null
          is_template?: boolean
          published_at?: string | null
          lineup_full_notified_at?: string | null
          lineup_reminder_enabled?: boolean | null
          suggest_from_submissions?: boolean
          lineup_arrival_time?: string | null
          lineup_change_notice?: LineupChangeNotice | null
          lineup_group_link?: string | null
          club_id?: string | null
          ticket_sales_closed_at?: string | null
          ticket_sales_closed_by?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Show>
        Relationships: []
      }
      show_marketing_designs: {
        Row: ShowMarketingDesign
        Insert: {
          id?: string
          show_id?: string | null
          club_id?: string | null
          kind?: MarketingDesignKind
          slot_count?: number
          width?: number | null
          height?: number | null
          label?: string | null
          file_url: string
          file_path: string
          file_name: string
          mime_type: string
          file_type: MarketingDesignFileType
          file_size?: number | null
          source?: PosterSource | null
          lineup_snapshot?: PosterLineupSnapshot | null
          poster_layout?: unknown | null
          layout_status?: MarketingLayoutStatus
          plate_url?: string | null
          plate_path?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<ShowMarketingDesign>
        Relationships: []
      }
      show_marketing_slots: {
        Row: ShowMarketingSlot
        Insert: {
          id?: string
          show_id: string
          slot_index: number
          role_label?: string | null
          artist_id?: string | null
          image_url?: string | null
          image_path?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<ShowMarketingSlot>
        Relationships: []
      }
      show_marketing_exports: {
        Row: ShowMarketingExport
        Insert: {
          id?: string
          show_id: string
          format: MarketingExportFormat
          file_url: string
          file_path: string
          width: number
          height: number
          source_poster_url?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<ShowMarketingExport>
        Relationships: []
      }
      show_requirements: {
        Row: ShowRequirement
        Insert: {
          id?: string
          show_id: string
          role_name: string
          quantity: number
          lineup_position?: number
          energy_level?: RequirementEnergy
          required_gender?: RequirementGender
          min_skill?: SkillLevel | null
          submissions_open?: boolean
          auto_started_at?: string | null
          rebook_paused_at?: string | null
          locked?: boolean
          duration_minutes?: number | null
          compensation_type?: RequirementCompensationType | null
          compensation_amount?: number | null
          compensation_percent?: number | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<ShowRequirement>
        Relationships: []
      }
      show_submissions: {
        Row: ShowSubmission
        Insert: {
          id?: string
          show_id: string
          show_requirement_id?: string | null
          artist_id: string
          source?: SubmissionSource
          invitation_id?: string | null
          status?: SubmissionStatus
          message?: string | null
          booking_offer_id?: string | null
          responded_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<ShowSubmission>
        Relationships: []
      }
      show_submission_invitations: {
        Row: ShowSubmissionInvitation
        Insert: {
          id?: string
          show_id: string
          artist_id: string
          token?: string
          sent_at?: string | null
          opened_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<ShowSubmissionInvitation>
        Relationships: []
      }
      booking_offers: {
        Row: BookingOffer
        Insert: {
          id?: string
          show_id: string
          artist_id: string
          show_requirement_id: string
          token?: string
          status?: BookingOfferStatus
          source?: BookingOfferSource
          fee_amount?: number | null
          currency?: string
          sent_at?: string | null
          responded_at?: string | null
          expires_at?: string | null
          reminded_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<BookingOffer>
        Relationships: []
      }
      confirmed_spots: {
        Row: ConfirmedSpot
        Insert: {
          id?: string
          show_id: string
          artist_id: string
          show_requirement_id: string
          booking_offer_id?: string | null
          fee_amount?: number | null
          currency?: string
          status?: ConfirmedSpotStatus
          lineup_reminder_sent_at?: string | null
          confirmed_at?: string | null
          cancelled_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<ConfirmedSpot>
        Relationships: []
      }
      customers: {
        Row: Customer
        Insert: {
          id?: string
          email: string
          name?: string | null
          phone?: string | null
          marketing_consent?: boolean
          stripe_customer_id?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Customer>
        Relationships: []
      }
      orders: {
        Row: Order
        Insert: {
          id?: string
          show_id?: string | null
          customer_id?: string | null
          stripe_checkout_session_id?: string | null
          stripe_payment_intent_id?: string | null
          stripe_customer_id?: string | null
          amount_total?: number | null
          currency?: string
          status?: OrderStatus
          buyer_email?: string | null
          buyer_name?: string | null
          club_id?: string | null
          stripe_connected_account_id?: string | null
          stripe_charge_id?: string | null
          stripe_application_fee_id?: string | null
          gross_amount?: number | null
          platform_fee_amount?: number | null
          stripe_fee_amount?: number | null
          stripe_fee_tax_amount?: number | null
          stripe_fee_status?: StripeFeeStatus
          stripe_fee_reconciled_at?: string | null
          club_net_amount?: number | null
          ticket_vat_amount?: number | null
          payment_method_type?: string | null
          refunded_amount?: number
          application_fee_refunded_amount?: number
          cancellation_reason?: OrderCancellationReason | null
          dispute_status?: string | null
          disputed_at?: string | null
          dispute_net_amount?: number
          refund_status?: string | null
          refund_attempts?: number
          last_refund_attempt_at?: string | null
          last_refund_error?: string | null
          refunded_at?: string | null
          refund_reason?: string | null
          ticket_email_sent_at?: string | null
          buyer_phone?: string | null
          marketing_opt_in?: boolean
          marketing_opt_in_at?: string | null
          ads_opt_in?: boolean
          ads_opt_in_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Order>
        Relationships: []
      }
      order_items: {
        Row: OrderItem
        Insert: {
          id?: string
          order_id: string
          ticket_type_id?: string | null
          type_name: string
          quantity: number
          unit_amount: number
          platform_fee_amount?: number | null
          created_at?: string
        }
        Update: Partial<OrderItem>
        Relationships: []
      }
      show_ticket_types: {
        Row: ShowTicketType
        Insert: {
          id?: string
          show_id: string
          name: string
          price: number
          discount_bps?: number
          quantity?: number | null
          promo_code?: string | null
          sales_end_mode?: TicketSalesEndMode
          sales_end_days?: number | null
          sales_end_at?: string | null
          position?: number
          stripe_product_id?: string | null
          archived_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Omit<ShowTicketType, 'unit_amount'>>
        Relationships: []
      }
      tickets: {
        Row: Ticket
        Insert: {
          id?: string
          show_id: string
          order_id: string
          customer_id?: string | null
          ticket_code?: string
          status?: TicketStatus
          ticket_type_id?: string | null
          unit_amount?: number | null
          checked_in_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Ticket>
        Relationships: []
      }
      app_errors: {
        Row: AppError
        Insert: {
          id?: string
          scope: string
          message: string
          stack?: string | null
          context?: Record<string, unknown>
          fingerprint?: string | null
          occurrences?: number
          last_seen_at?: string
          resolved_at?: string | null
          resolved_by?: string | null
          created_at?: string
        }
        Update: Partial<AppError>
        Relationships: []
      }
      email_logs: {
        Row: EmailLog
        Insert: {
          id?: string
          recipient_email: string
          subject?: string | null
          template_name?: string | null
          resend_email_id?: string | null
          status?: EmailLogStatus
          error_message?: string | null
          payload?: unknown | null
          created_at?: string
          sent_at?: string | null
        }
        Update: Partial<EmailLog>
        Relationships: []
      }
      marketing_tasks: {
        Row: MarketingTask
        Insert: {
          id?: string
          show_id: string
          task_key?: MarketingTaskKey | null
          label?: string | null
          is_completed?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: Partial<MarketingTask>
        Relationships: []
      }
      booking_scoring_config: {
        Row: BookingScoringConfig
        Insert: {
          id?: string
          quality_weight?: number
          rotation_penalty?: number
          rotation_window_days?: number
          conflict_window_hours?: number
          offers_per_day?: number
          offers_per_slot?: number
          offer_response_days?: number
          late_offer_response_hours?: number
          rush_days?: number
          reminder_hours?: number
          lineup_deadline_days?: number
          max_open_offers_per_comedian?: number
          updated_at?: string
        }
        Update: Partial<Omit<BookingScoringConfig, 'id'>>
        Relationships: []
      }
      show_artist_booking_exclusions: {
        Row: ShowArtistBookingExclusion
        Insert: {
          id?: string
          show_id: string
          artist_id: string
          reason?: string | null
          created_at?: string
        }
        Update: Partial<ShowArtistBookingExclusion>
        Relationships: []
      }
      spot_withdrawals: {
        Row: SpotWithdrawal
        Insert: {
          id?: string
          confirmed_spot_id: string
          show_id: string
          show_requirement_id?: string | null
          artist_id: string
          token?: string
          reason?: string | null
          decision?: SpotWithdrawalDecision | null
          decided_at?: string | null
          created_at?: string
        }
        Update: Partial<SpotWithdrawal>
        Relationships: []
      }
      clubs: {
        Row: Club
        Insert: {
          id?: string
          name: string
          slug: string
          description?: string | null
          logo_url?: string | null
          header_image_url?: string | null
          gallery_image_urls?: string[]
          location_name?: string | null
          address_line?: string | null
          city?: string | null
          brand_color?: string | null
          country?: string
          currency?: string
          legal_name?: string | null
          org_number?: string | null
          support_email?: string | null
          invoice_email?: string | null
          stripe_account_id?: string | null
          charges_enabled?: boolean
          payouts_enabled?: boolean
          onboarding_completed_at?: string | null
          requirements_due?: unknown | null
          platform_fee_bps?: number
          commission_vat_bps?: number
          ticket_vat_bps?: number
          payout_hold_days?: number
          artist_share_bps?: number
          lineup_deadline_days?: number | null
          payout_schedule_interval?: string | null
          payout_schedule_checked_at?: string | null
          setup_guide_dismissed_at?: string | null
          lineup_reminder_default?: boolean
          contact_email?: string | null
          contact_phone?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Club>
        Relationships: []
      }
      club_locations: {
        Row: ClubLocation
        Insert: {
          id?: string
          club_id: string
          name: string
          address_line?: string | null
          sort_order?: number
          created_at?: string
          updated_at?: string
        }
        Update: Partial<ClubLocation>
        Relationships: []
      }
      club_payouts: {
        Row: ClubPayout
        Insert: {
          id?: string
          club_id: string
          amount: number
          currency?: string
          stripe_payout_id?: string | null
          period_start?: string | null
          period_end?: string | null
          status?: ClubPayoutStatus
          origin?: ClubPayoutOrigin
          stripe_account_id?: string | null
          arrival_date?: string | null
          failure_code?: string | null
          failure_reason?: string | null
          failed_at?: string | null
          cancelled_at?: string | null
          status_synced_at?: string | null
          created_at?: string
          updated_at?: string
          paid_at?: string | null
        }
        Update: Partial<ClubPayout>
        Relationships: []
      }
      platform_balance_transactions: {
        Row: PlatformBalanceTransaction
        Insert: Omit<PlatformBalanceTransaction, 'synced_at' | 'fee' | 'source_id' | 'description' | 'connected_account_id' | 'charge_id' | 'available_on'> & {
          fee?: number
          source_id?: string | null
          description?: string | null
          connected_account_id?: string | null
          charge_id?: string | null
          available_on?: string | null
          synced_at?: string
        }
        Update: Partial<PlatformBalanceTransaction>
        Relationships: []
      }
      stripe_fee_entries: {
        Row: StripeFeeEntry
        Insert: {
          id?: string
          livemode: boolean
          row_key: string
          report_run_id: string
          balance_transaction_id?: string | null
          fee_transaction_id?: string | null
          incurred_by?: string | null
          incurred_by_type?: string | null
          incurred_at?: string | null
          order_id?: string | null
          amount: number
          tax_amount?: number
          currency: string
          product?: string | null
          feature_name?: string | null
          fee_description?: string | null
          created_at?: string
        }
        Update: Partial<StripeFeeEntry>
        Relationships: []
      }
      stripe_fee_report_runs: {
        Row: StripeFeeReportRun
        Insert: {
          id?: string
          livemode: boolean
          report_run_id: string
          report_type: string
          interval_start: string
          interval_end: string
          status?: StripeFeeReportRunStatus
          error?: string | null
          row_count?: number | null
          processed_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<StripeFeeReportRun>
        Relationships: []
      }
      club_settlements: {
        Row: ClubSettlement
        Insert: {
          id?: string
          club_id: string
          period_start: string
          period_end: string
          gross_amount?: number
          commission_amount?: number
          commission_vat_amount?: number
          refunded_amount?: number
          net_amount?: number
          currency?: string
          document_number?: string | null
          issued_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<ClubSettlement>
        Relationships: []
      }
      club_memberships: {
        Row: ClubMembership
        Insert: {
          id?: string
          club_id: string
          profile_id: string
          created_at?: string
        }
        Update: Partial<ClubMembership>
        Relationships: []
      }
      city_subscribers: {
        Row: CitySubscriber
        Insert: {
          id?: string
          email: string
          city?: string
          source?: string | null
          created_at?: string
        }
        Update: Partial<CitySubscriber>
        Relationships: []
      }
      club_beta_requests: {
        Row: ClubBetaRequest
        Insert: {
          id?: string
          club_name: string
          email: string
          source?: string | null
          status?: ClubBetaRequestStatus
          note?: string | null
          club_id?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<ClubBetaRequest>
        Relationships: []
      }
      artist_fee_invoices: {
        Row: ArtistFeeInvoice
        Insert: {
          id?: string
          reference: string
          token?: string
          spot_id: string
          show_id: string
          artist_id: string
          club_id?: string | null
          amount: number
          currency?: string
          agreement?: string | null
          bank_account_number?: string | null
          artist_email?: string | null
          status?: ArtistFeeInvoiceStatus
          issued_at?: string
          last_sent_at?: string | null
          send_count?: number
          received_at?: string | null
          approved_at?: string | null
          paid_at?: string | null
          handled_by?: string | null
          note?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<ArtistFeeInvoice>
        Relationships: []
      }
    }
    Views: {
      /** Solgte billetter per show. Se migrasjon 031. */
      show_ticket_counts: {
        Row: {
          show_id: string
          sold_tickets: number
        }
        Relationships: []
      }
      /** Solgte billetter per billettype. Se migrasjon 073. */
      ticket_type_counts: {
        Row: {
          ticket_type_id: string
          show_id: string
          sold_tickets: number
        }
        Relationships: []
      }
      /** Komikerkatalogen bak «Discover comedians». Se migrasjon 035. */
      artist_directory: {
        Row: {
          id: string
          full_name: string
          stage_name: string | null
          profile_image_url: string | null
          city: string | null
          country: string | null
          category: ArtistType[] | null
          status: ArtistStatus
          created_at: string
          /** Bekreftede, spilte og utbetalte spots. */
          bookings: number
        }
        Relationships: []
      }
      /** Tickethalos resultat per måned fra plattformkontoen. Se migrasjon 047. */
      platform_ledger_monthly: {
        Row: {
          month: string
          livemode: boolean
          currency: string
          commission_amount: number
          commission_refunded_amount: number
          stripe_fee_amount: number
          other_amount: number
          margin_amount: number
        }
        Relationships: []
      }
    }
    Functions: {
      accept_booking_offer: {
        Args: { p_token: string }
        Returns: {
          result: 'accepted' | 'filled_by_other' | 'already_booked' | 'declined' | 'expired' | 'cancelled'
          offer_id: string
          show_id: string
          artist_id: string
          show_requirement_id: string
          confirmed_spot_id: string | null
          should_notify: boolean
        }[]
      }
      complete_checkout_order: {
        Args: {
          p_show_id: string
          p_session_id: string
          p_payment_intent_id?: string | null
          p_stripe_customer_id?: string | null
          p_amount_total?: number | null
          p_currency?: string | null
          p_buyer_email?: string | null
          p_buyer_name?: string | null
          p_club_id?: string | null
          p_connected_account_id?: string | null
          p_charge_id?: string | null
          p_application_fee_id?: string | null
          p_platform_fee_amount?: number | null
          p_payment_method_type?: string | null
          /** Antall billetter i bestillingen. Se migrasjon 036. */
          p_quantity?: number | null
          /** Navn per billett, i samme rekkefølge. */
          p_ticket_names?: string[] | null
          /** Linjene per billettype. Null = showets første type. Se migrasjon 073. */
          p_items?: Array<{
            type_id: string | null
            quantity: number
            unit_amount: number
            platform_fee_amount: number | null
          }> | null
          p_buyer_phone?: string | null
          p_marketing_opt_in?: boolean | null
        }
        Returns: {
          result: 'created' | 'duplicate' | 'sold_out' | 'invalid_show' | 'sales_closed'
          order_id: string
          ticket_code: string | null
          ticket_codes: string[] | null
          duplicate: boolean
        }[]
      }
      /** Skriver en feil, eller teller opp en lik feil som venter. Se migrasjon 070. */
      record_app_error: {
        Args: {
          p_scope: string
          p_message: string
          p_stack: string | null
          p_context: Record<string, unknown>
          p_fingerprint: string
        }
        Returns: string
      }
      /** «Klar for utbetaling» fra hovedboken. Se migrasjon 047. */
      club_releasable_amount: {
        Args: { p_club_id: string }
        Returns: {
          earned_amount: number
          committed_amount: number
          releasable_amount: number
          cutoff_date: string | null
        }[]
      }
      /** Atomisk reservasjon av neste utbetaling. Tom liste = ingenting å utbetale. */
      reserve_club_payout: {
        Args: {
          p_club_id: string
          p_available_amount: number
          p_currency: string
          p_stripe_account_id: string
        }
        Returns: {
          payout_id: string
          amount: number
          resumed: boolean
          created_at: string
          releasable_amount: number | null
        }[]
      }
      show_sales_summary: {
        Args: { p_show_id: string }
        Returns: {
          paid_orders: number
          paid_amount: number
          valid_tickets: number
          used_tickets: number
          refunded_orders: number
          awaiting_refund_orders: number
          awaiting_refund_amount: number
          total_orders: number
          fee_invoices: number
          open_dispute_orders: number
          pending_refund_orders: number
        }[]
      }
      /** Den eneste veien et show slettes. Se migrasjon 047. */
      delete_show: {
        Args: { p_show_id: string; p_actor_id?: string | null }
        Returns: {
          result: 'blocked' | 'archived' | 'deleted' | 'not_found'
          paid_orders: number
          valid_tickets: number
          used_tickets: number
          awaiting_refund_orders: number
        }[]
      }
    }
    Enums: Record<string, never>
    CompositeTypes: Record<string, never>
  }
}
