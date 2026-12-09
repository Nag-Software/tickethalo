import type { PerformanceRating, SkillLevel } from '@/types/database'

export type { SkillLevel }

/**
 * Scoren komikeren bygger opp, kveld for kveld.
 *
 * Scoren ble før satt for hånd, og deretter automatisk til 7 for alle, fordi
 * ingen satte den. Da sa den ingenting. Nå er den snittet av vurderingene
 * klubbene gir etter showet, og det er den eneste veien den endrer seg på.
 *
 * Scoren avgjør først og fremst rekkefølgen i køen — se `candidatePoints`
 * i lib/booking-rules.ts. Den kvalifiserer bare på én måte: bookeren kan sette
 * et minste skill level på en plass (`min_skill`), og nivået er avledet
 * av scoren (`skillLevelFromScore`). Uten et slikt krav stenger scoren ingen
 * ute. Det er alltid klubbens egen score som teller, aldri den globale.
 */

/** Hva hver vurdering er verdt på skalaen 0–10. */
const RATING_VALUE: Record<PerformanceRating, number> = {
  weak: 0,
  medium: 5,
  strong: 10,
  no_show: 0,
}

/**
 * Hvor tungt vurderingen teller.
 *
 * At noen ikke dukker opp, er verre for klubben enn at kvelden var svak:
 * da står publikum der, og bookeren må finne noen på en time. Derfor teller
 * den som to kvelder.
 */
const RATING_WEIGHT: Record<PerformanceRating, number> = {
  weak: 1,
  medium: 1,
  strong: 1,
  no_show: 2,
}

export const PERFORMANCE_RATINGS: PerformanceRating[] = ['strong', 'medium', 'weak', 'no_show']

export const RATING_LABELS: Record<PerformanceRating, string> = {
  strong: 'Strong',
  medium: 'Medium',
  weak: 'Weak',
  no_show: 'Cancelled / no-show',
}

/** Scoren en komiker uten vurderinger har. Midt på skalaen. */
export const NEUTRAL_SCORE = 5

/** Hvor mange vurderinger tilbake i tid snittet ser. */
export const SCORE_WINDOW = 10

/**
 * Minste antall kvelder snittet regnes over.
 *
 * Har komikeren færre, fylles resten opp med nøytrale 5. Ellers ville én
 * sterk kveld gitt 10,0 og en plass foran alle andre, og én svak kveld
 * 0,0 og en vei ut som tar fem show å gå tilbake.
 */
export const MIN_RATED_EVENINGS = 3

/**
 * Scoren, regnet ut fra vurderingene. Nyeste først.
 *
 * | Vurderinger            | Score |
 * |------------------------|-------|
 * | Ingen                  | 5,0   |
 * | Sterkt                 | 6,7   |
 * | Sterkt, sterkt         | 8,3   |
 * | Sterkt × 3, så middels | 8,8   |
 * | Sterkt × 5, så avlyste | 7,1   |
 * | Svakt, svakt           | 1,7   |
 */
export function scoreFromRatings(ratings: PerformanceRating[]): number {
  const recent = ratings.slice(0, SCORE_WINDOW)

  const values: number[] = []
  for (const rating of recent) {
    const value = RATING_VALUE[rating]
    const weight = RATING_WEIGHT[rating]
    if (value == null || weight == null) continue
    for (let i = 0; i < weight; i++) values.push(value)
  }

  while (values.length < MIN_RATED_EVENINGS) values.push(NEUTRAL_SCORE)

  const total = values.reduce((sum, value) => sum + value, 0)
  const average = total / values.length

  // Én desimal. Kolonnen er numeric(3,1), så alt annet avrundes likevel —
  // bedre å gjøre det her, der tallet også vises.
  return Math.round(average * 10) / 10
}

/** Scoren som tekst, slik den vises i admin: «7,5». */
export function formatScore(score: number | null | undefined): string {
  if (score == null || !Number.isFinite(Number(score))) return '–'
  return Number(score).toFixed(1).replace('.', ',')
}

// ─── Skill level ─────────────────────────────────────────────────────────

/**
 * Skill level 1–6, som et terningkast — scoren slik bookeren ser den.
 *
 * Bookerne ville ha et nivå å sette krav etter, men et tall med desimaler er
 * både for presist og for lett å lese som en dom over personen. Nivået
 * avledes av klubbens egen score (Auto), og en som ikke er vurdert, står på 3.
 *
 * Klubben kan sette nivået selv (`club_artists.skill_override`, migrasjon
 * 104): klubben kjenner ofte komikeren fra før. Valget vinner over scoren til
 * klubben setter det tilbake til Auto. Bruk `effectiveSkillLevel` overalt
 * nivået vises eller sjekkes.
 *
 * Gamle Low / Medium / High ble 3 / 4 / 5 på komikerne (migrasjon 104). Som
 * krav på en plass ble Medium 3 og High 5 (migrasjon 105).
 */

export const SKILL_LEVELS: SkillLevel[] = [1, 2, 3, 4, 5, 6]

/**
 * Grensene på scoren (0–10), ett sted. Tallet er nedre grense for nivået,
 * og hører til nivået: 6,0 er 4, 5,9 er 3.
 *
 * | Vurderinger          | Score | Nivå |
 * |----------------------|-------|------|
 * | Svakt, svakt         | 1,7   | 1    |
 * | Svakt                | 3,3   | 2    |
 * | Ingen / middels      | 5,0   | 3    |
 * | Sterkt               | 6,7   | 4    |
 * | Sterkt, sterkt       | 8,3   | 5    |
 * | Sterkt × 3           | 10,0  | 6    |
 *
 * Nivå 3 spenner fra 4 til 6, så én middels kveld blant flere ikke flytter
 * en nøytral komiker.
 */
export const SKILL_SCORE_FLOORS: Record<Exclude<SkillLevel, 1>, number> = {
  2: 2,
  3: 4,
  4: 6,
  5: 7.5,
  6: 9,
}

/** Nivået en komiker uten vurderinger står på. */
export const DEFAULT_SKILL_LEVEL: SkillLevel = 3

export function skillLevelLabel(level: SkillLevel): string {
  return String(level)
}

/**
 * Minstekravet på en plass, slik bookeren velger og leser det: bare tallet.
 * Feltet heter «Min. skill», så «eller høyere» ligger i navnet.
 */
export function skillRequirementLabel(level: SkillLevel): string {
  return String(level)
}

export function skillLevelFromScore(score: number | null | undefined): SkillLevel {
  const value = score == null || !Number.isFinite(Number(score)) ? NEUTRAL_SCORE : Number(score)
  let level: SkillLevel = 1
  for (const candidate of [2, 3, 4, 5, 6] as const) {
    if (value >= SKILL_SCORE_FLOORS[candidate]) level = candidate
  }
  return level
}

/**
 * Nivået klubben ser og booker etter: klubbens eget valg når det er satt,
 * ellers det scoren gir.
 */
export function effectiveSkillLevel(
  score: number | null | undefined,
  override: SkillLevel | null | undefined,
): SkillLevel {
  return isSkillLevel(override) ? override : skillLevelFromScore(score)
}

/**
 * Om komikeren holder til plassens minstekrav: nivået er tallet eller høyere.
 * Null og 1 slipper alle inn. `override` er klubbens eget valg av nivå — se
 * `effectiveSkillLevel`.
 */
export function meetsSkillLevel(
  score: number | null | undefined,
  minimum: SkillLevel | null | undefined,
  override?: SkillLevel | null,
): boolean {
  if (!isSkillLevel(minimum) || minimum <= 1) return true
  return effectiveSkillLevel(score, override) >= minimum
}

/**
 * Scoren køen rangerer etter (0–10).
 *
 * Auto: klubbens egen score, som før. Har klubben satt nivået selv, teller
 * midten av nivåets spenn i stedet — ellers ville en komiker klubben har
 * satt til 6, stått bak en på Auto med 5 i rangeringen.
 */
export function rankingScore(score: number, override: SkillLevel | null | undefined): number {
  if (!isSkillLevel(override)) return score
  return SKILL_MIDPOINTS[override]
}

const SKILL_MIDPOINTS: Record<SkillLevel, number> = {
  1: 1,
  2: 3,
  3: 5,
  4: 6.75,
  5: 8.25,
  6: 9.5,
}

export function isSkillLevel(value: unknown): value is SkillLevel {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 6
}

/** Fra et skjema eller databasen: «4» og 4 blir 4, alt annet null. */
export function toSkillLevel(value: unknown): SkillLevel | null {
  if (value == null || value === '') return null
  const number = typeof value === 'number' ? value : Number(value)
  return isSkillLevel(number) ? number : null
}

// ─── Global score ────────────────────────────────────────────────────────

/** Én klubbs score for komikeren, og hvor mange vurderinger den bygger på. */
export type ClubScoreSample = { score: number; reviewCount: number }

export type GlobalScore = {
  /** Null = ingen klubb har vurdert komikeren. */
  score: number | null
  reviewCount: number
  clubCount: number
}

/**
 * Komikerens score på tvers av klubbene — bare for superadmin.
 *
 * Bookingen bruker den ikke. Klubbene har ikke samme publikum (se
 * lib/artist-reviews.ts), så et snitt over alle sier noe om komikeren på
 * plattformen, men ingenting om hvem som passer en bestemt klubb.
 *
 * Snittet er vektet med hvor mange vurderinger hver klubb har gitt: en klubb
 * som har sett komikeren tolv ganger, vet mer enn en som har sett hen én
 * gang. Klubber uten vurderinger er ikke med — deres 5,0 er ikke en mening,
 * bare et utgangspunkt.
 */
export function globalScore(clubs: ClubScoreSample[]): GlobalScore {
  const rated = clubs.filter((club) => club.reviewCount > 0 && Number.isFinite(club.score))
  const reviewCount = rated.reduce((sum, club) => sum + club.reviewCount, 0)
  if (reviewCount === 0) return { score: null, reviewCount: 0, clubCount: 0 }

  const weighted = rated.reduce((sum, club) => sum + club.score * club.reviewCount, 0)
  return {
    score: Math.round((weighted / reviewCount) * 10) / 10,
    reviewCount,
    clubCount: rated.length,
  }
}
