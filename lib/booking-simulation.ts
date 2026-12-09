import { effectiveSkillLevel, rankingScore, type SkillLevel } from '@/lib/artist-score'
import { candidatePoints, rankCandidates, requirementBlocker, spotOrder, type HardRequirement } from '@/lib/booking-rules'
import type { BookingSettings } from '@/lib/booking-settings'
import { isConflicted, poolExclusion, rotationFacts, type PoolComedian, type PoolShow } from '@/lib/booking-pool'

/**
 * Simuleringen på /superadmin/booking.
 *
 * Regner på de samme komikerne og med de samme funksjonene som motoren —
 * `poolExclusion`, `requirementBlocker`, `spotOrder` og `candidatePoints` —
 * men med innstillingene superadmin skriver inn, og uten å sende noe. Ren,
 * så den kjører i nettleseren og svarer mens man drar i en glidebryter.
 */

/** De faste reglene, i den rekkefølgen en komiker faller ut. */
export const FIXED_RULES = [
  { key: 'not_approved', label: 'Approved on the platform', help: 'Comedians who are pending, rejected or suspended never get offers.' },
  { key: 'needs_approval', label: 'On the club’s roster', help: 'Applicants the club has not approved yet are only booked by hand. Approving adds them to the roster.' },
  { key: 'guest', label: 'Guests only when they applied', help: 'A guest on the club’s roster is only offered a show they applied for.' },
  { key: 'unavailable', label: 'Free that date', help: 'Comedians who marked the date as busy are left out.' },
  { key: 'clash', label: 'No clash with another show', help: 'Not on another stage that evening, closer than the clash window.' },
  { key: 'role', label: 'Plays the role', help: 'The club has booked them as this spot type (or the applicant lists it).' },
  { key: 'energy', label: 'Matches the energy', help: 'Only when the spot asks for a specific energy.' },
  { key: 'gender', label: 'Matches the gender', help: 'Only when the spot asks for one.' },
  { key: 'skill', label: 'Skill level at or above the minimum', help: 'The club’s own level, or Auto from post-show reviews.' },
] as const

export type RuleKey = (typeof FIXED_RULES)[number]['key']

/** Hva som teller i køen. Av = poengene for den delen er null. */
export type PriorityToggles = {
  skill: boolean
  rotation: boolean
  applicantsFirst: boolean
}

export const ALL_PRIORITIES_ON: PriorityToggles = { skill: true, rotation: true, applicantsFirst: true }

export type SimSpot = HardRequirement & { quantity: number }

export type SimOptions = {
  settings: BookingSettings
  /** Regler som er slått av i simuleringen. I produksjon er alle på. */
  disabledRules?: ReadonlySet<RuleKey>
  priority?: PriorityToggles
}

export type RankedRow = {
  comedian: PoolComedian
  position: number
  level: SkillLevel
  /** Scoren køen rangerer etter: klubbens score, eller midten av nivået klubben satte. */
  rankingScore: number
  skillPoints: number
  rotationPoints: number
  points: number
  applied: boolean
  clubBookingsInWindow: number
  lastClubBookingDate: string | null
}

export type SpotSimulation = {
  funnel: Array<{ rule: RuleKey; before: number; removed: number; disabled: boolean }>
  eligible: number
  ranked: RankedRow[]
  excluded: Array<{ comedian: PoolComedian; rule: RuleKey }>
  waves: Array<{ day: number; offersOut: number; newIds: string[] }>
}

/** Innstillingene med de av-slåtte prioriteringene satt til null. */
export function effectiveSettings(settings: BookingSettings, priority: PriorityToggles = ALL_PRIORITIES_ON): BookingSettings {
  return {
    ...settings,
    quality_weight: priority.skill ? settings.quality_weight : 0,
    rotation_penalty: priority.rotation ? settings.rotation_penalty : 0,
  }
}

/** Den første regelen komikeren stopper på, blant reglene som er på. */
export function firstFailingRule(
  comedian: PoolComedian,
  show: PoolShow,
  spot: HardRequirement,
  settings: BookingSettings,
  disabled: ReadonlySet<RuleKey> = new Set(),
): RuleKey | null {
  const exclusion = poolExclusion(comedian)
  const checks: Array<[RuleKey, () => boolean]> = [
    ['not_approved', () => exclusion === 'not_approved'],
    ['needs_approval', () => exclusion === 'needs_approval'],
    ['guest', () => comedian.booking_type === 'guest' && !comedian.applied],
    ['unavailable', () => comedian.unavailable],
    ['clash', () => isConflicted(comedian, show, settings)],
  ]
  for (const [rule, fails] of checks) {
    if (!disabled.has(rule) && fails()) return rule
  }

  // Kravene på plassen: samme funksjon som motoren. En regel som er slått av,
  // tas ut ved å nøytralisere kravet og spørre på nytt.
  const relaxed: HardRequirement = {
    role_name: spot.role_name,
    energy_level: disabled.has('energy') ? 'any' : spot.energy_level,
    required_gender: disabled.has('gender') ? 'any' : spot.required_gender,
    min_skill: disabled.has('skill') ? null : spot.min_skill,
  }
  const blocker = requirementBlocker(comedian, relaxed)
  if (blocker === 'role' && disabled.has('role')) {
    // Uten rollekravet: sjekk resten som om rollen passet.
    const rest = requirementBlocker({ ...comedian, category: [spot.role_name] }, relaxed)
    return rest
  }
  return blocker
}

export function simulateSpot(pool: PoolComedian[], show: PoolShow, spot: SimSpot, options: SimOptions): SpotSimulation {
  const disabled = options.disabledRules ?? new Set<RuleKey>()
  const priority = options.priority ?? ALL_PRIORITIES_ON
  const settings = options.settings
  const scoring = effectiveSettings(settings, priority)

  const excluded: SpotSimulation['excluded'] = []
  const passing: PoolComedian[] = []
  const removedBy = new Map<RuleKey, number>()

  for (const comedian of pool) {
    const rule = firstFailingRule(comedian, show, spot, settings, disabled)
    if (rule) {
      excluded.push({ comedian, rule })
      removedBy.set(rule, (removedBy.get(rule) ?? 0) + 1)
    } else {
      passing.push(comedian)
    }
  }

  let remaining = pool.length
  const funnel = FIXED_RULES.map(({ key }) => {
    const removed = removedBy.get(key) ?? 0
    const row = { rule: key, before: remaining, removed, disabled: disabled.has(key) }
    remaining -= removed
    return row
  })

  const candidates = passing.map((comedian) => ({
    ...comedian,
    ...rotationFacts(comedian, show, settings),
  }))
  const ordered = priority.applicantsFirst
    ? spotOrder(candidates, undefined, scoring)
    : rankCandidates(candidates, scoring)

  const ranked = ordered.map((candidate, index): RankedRow => {
    const score = rankingScore(candidate.score, candidate.skill_override)
    const skillPoints = (score / 10) * scoring.quality_weight
    const rotationPoints = candidate.clubBookingsInWindow * scoring.rotation_penalty
    return {
      comedian: candidate,
      position: index + 1,
      level: effectiveSkillLevel(candidate.score, candidate.skill_override),
      rankingScore: score,
      skillPoints,
      rotationPoints,
      points: candidatePoints(candidate, scoring),
      applied: candidate.applied,
      clubBookingsInWindow: candidate.clubBookingsInWindow,
      lastClubBookingDate: candidate.lastClubBookingDate,
    }
  })

  return {
    funnel,
    eligible: ranked.length,
    ranked,
    excluded,
    waves: offerWaves(ranked.map((row) => row.comedian.id), spot.quantity, settings),
  }
}

/**
 * Hvem som får tilbud dag for dag på én plass, hvis ingen svarer.
 *
 * Samme mål som `offerTarget`: `tilbud per dag × dag` per ledig sete, med
 * taket `offers_per_slot`. Nærmer lineup-fristen seg (hastemodus), går hele
 * taket ut med en gang — det vises ikke her.
 */
export function offerWaves(order: string[], quantity: number, settings: BookingSettings, maxDays = 10) {
  const seats = Math.max(1, quantity)
  const waves: SpotSimulation['waves'] = []
  let sent = 0
  for (let day = 1; day <= maxDays; day++) {
    const target = Math.min(settings.offers_per_slot, settings.offers_per_day * day) * seats
    const out = Math.min(order.length, target)
    if (out <= sent) break
    waves.push({ day, offersOut: out, newIds: order.slice(sent, out) })
    sent = out
  }
  return waves
}

export type SeasonResult = {
  shows: Array<{ date: string; lineup: string[] }>
  /** Hvor mange kvelder hver komiker fikk, alle i poolen med, også null. */
  counts: Array<{ comedian: PoolComedian; bookings: number }>
  /** Hvor jevnt det ble: 0 = helt likt, 1 = alt til én. Gini over de kvalifiserte. */
  inequality: number
  /**
   * Kveldene per nivå. Det er her rettferdigheten synes: de beste skal få
   * mest, men innen ett nivå skal kveldene gå på rundgang.
   */
  byLevel: Array<{ level: SkillLevel; comedians: number; booked: number; evenings: number; most: number }>
}

/**
 * Mange show etter hverandre på samme plass, der de øverste i køen sier ja.
 *
 * Viser om rotasjonen sprer kveldene: hver booking teller i vinduet til de
 * neste showene, akkurat som en ekte bekreftet plass. Utilgjengelighet og
 * kollisjon gjelder én bestemt dato, og er ikke med her.
 */
export function simulateSeason(
  pool: PoolComedian[],
  start: PoolShow,
  spot: SimSpot,
  options: SimOptions & { shows: number; everyDays: number },
): SeasonResult {
  const disabled = new Set<RuleKey>([...(options.disabledRules ?? []), 'unavailable', 'clash'])
  const extra = new Map<string, Array<{ show_id: string; date: string }>>()
  const shows: SeasonResult['shows'] = []

  for (let index = 0; index < options.shows; index++) {
    const date = addDays(start.date, index * options.everyDays)
    const show: PoolShow = { id: `season-${index}`, date, start_time: start.start_time }
    const withHistory = pool.map((comedian) => ({
      ...comedian,
      // Ingen søknader på show som ikke finnes.
      applied: false,
      clubBookings: [...comedian.clubBookings, ...(extra.get(comedian.id) ?? [])],
    }))
    const result = simulateSpot(withHistory, show, spot, { ...options, disabledRules: disabled })
    const lineup = result.ranked.slice(0, Math.max(1, spot.quantity)).map((row) => row.comedian.id)
    for (const id of lineup) {
      const list = extra.get(id) ?? []
      list.push({ show_id: show.id, date })
      extra.set(id, list)
    }
    shows.push({ date, lineup })
  }

  const eligibleIds = new Set(
    simulateSpot(pool.map((comedian) => ({ ...comedian, applied: false })), start, spot, { ...options, disabledRules: disabled })
      .ranked.map((row) => row.comedian.id),
  )
  const counts = pool
    .filter((comedian) => eligibleIds.has(comedian.id))
    .map((comedian) => ({ comedian, bookings: extra.get(comedian.id)?.length ?? 0 }))
    .sort((a, b) => b.bookings - a.bookings)

  const levels = new Map<SkillLevel, SeasonResult['byLevel'][number]>()
  for (const { comedian, bookings } of counts) {
    const level = effectiveSkillLevel(comedian.score, comedian.skill_override)
    const row = levels.get(level) ?? { level, comedians: 0, booked: 0, evenings: 0, most: 0 }
    row.comedians += 1
    row.evenings += bookings
    if (bookings > 0) row.booked += 1
    row.most = Math.max(row.most, bookings)
    levels.set(level, row)
  }
  const byLevel = [...levels.values()].sort((a, b) => b.level - a.level)

  return { shows, counts, inequality: gini(counts.map((row) => row.bookings)), byLevel }
}

function gini(values: number[]): number {
  const total = values.reduce((sum, value) => sum + value, 0)
  if (values.length < 2 || total === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  let weighted = 0
  sorted.forEach((value, index) => { weighted += (index + 1) * value })
  return (2 * weighted) / (values.length * total) - (values.length + 1) / values.length
}

function addDays(date: string, days: number): string {
  const base = Date.parse(`${date}T00:00:00Z`)
  if (Number.isNaN(base)) return date
  return new Date(base + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
}
