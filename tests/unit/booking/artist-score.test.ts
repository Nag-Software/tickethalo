import { describe, expect, it } from 'vitest'
import { effectiveSkillLevel, formatScore, globalScore, meetsSkillLevel, NEUTRAL_SCORE, scoreFromRatings, rankingScore, SKILL_LEVELS, skillLevelFromScore, skillRequirementLabel, toSkillLevel } from '@/lib/artist-score'
import type { PerformanceRating } from '@/types/database'

const repeat = (rating: PerformanceRating, times: number): PerformanceRating[] =>
  Array.from({ length: times }, () => rating)

/**
 * Tabellen i docs/booking-algoritmen.md, punkt 3. Endrer noen tallene her,
 * endres køen for alle komikere på plattformen — så testen er fasiten.
 */
describe('scoren fra vurderingene', () => {
  it('starter på 5,0 for den som ikke har spilt ennå', () => {
    expect(scoreFromRatings([])).toBe(5)
  })

  it('følger tabellen', () => {
    expect(scoreFromRatings(['strong'])).toBe(6.7)
    expect(scoreFromRatings(['strong', 'strong'])).toBe(8.3)
    expect(scoreFromRatings(['medium', 'strong', 'strong', 'strong'])).toBe(8.8)
    expect(scoreFromRatings(['no_show', ...repeat('strong', 5)])).toBe(7.1)
    expect(scoreFromRatings(['weak', 'weak'])).toBe(1.7)
  })

  it('lar ikke én kveld avgjøre alt', () => {
    // Uten utfyllingen til tre kvelder ville én sterk gitt 10,0 og en plass
    // foran alle andre, og én svak 0,0 og en vei ut som tar fem show.
    expect(scoreFromRatings(['strong'])).toBeLessThan(10)
    expect(scoreFromRatings(['weak'])).toBeGreaterThan(0)
  })

  it('teller «avlyste» som to svake kvelder', () => {
    expect(scoreFromRatings(['no_show'])).toBeLessThan(scoreFromRatings(['weak']))
  })

  it('ser bare på de ti siste', () => {
    // Elleve sterke og så én svak: den svake faller utenfor vinduet.
    expect(scoreFromRatings([...repeat('strong', 10), 'weak'])).toBe(10)
  })

  it('lar ingen bygge seg fast på toppen', () => {
    const afterTenStrong = scoreFromRatings(repeat('strong', 10))
    const afterOneBadNight = scoreFromRatings(['weak', ...repeat('strong', 9)])
    expect(afterOneBadNight).toBeLessThan(afterTenStrong)
  })

  it('lar en dårlig kveld hentes inn igjen', () => {
    const afterBadNight = scoreFromRatings(['weak'])
    const afterRecovery = scoreFromRatings([...repeat('strong', 4), 'weak'])
    expect(afterRecovery).toBeGreaterThan(afterBadNight)
  })

  it('holder seg innenfor 0 og 10', () => {
    expect(scoreFromRatings(repeat('strong', 10))).toBe(10)
    expect(scoreFromRatings(repeat('weak', 10))).toBe(0)
    expect(scoreFromRatings(repeat('no_show', 10))).toBe(0)
  })
})

describe('scoren som tekst', () => {
  it('skrives med én desimal og norsk komma', () => {
    expect(formatScore(7.5)).toBe('7,5')
    expect(formatScore(10)).toBe('10,0')
  })

  it('viser en strek når scoren mangler', () => {
    expect(formatScore(null)).toBe('–')
    expect(formatScore(undefined)).toBe('–')
  })
})

// Skill level 1–6, som terningkast (ClickUp 2026-12-09). 3 for den som ikke
// er vurdert; gamle Low / Medium / High ble 3 / 4 / 5 (migrasjon 104).
describe('skill level fra scoren', () => {
  it('følger grensene, med grensen som del av nivået over', () => {
    expect(skillLevelFromScore(0)).toBe(1)
    expect(skillLevelFromScore(1.9)).toBe(1)
    expect(skillLevelFromScore(2)).toBe(2)
    expect(skillLevelFromScore(3.9)).toBe(2)
    expect(skillLevelFromScore(4)).toBe(3)
    expect(skillLevelFromScore(5.9)).toBe(3)
    expect(skillLevelFromScore(6)).toBe(4)
    expect(skillLevelFromScore(7.4)).toBe(4)
    expect(skillLevelFromScore(7.5)).toBe(5)
    expect(skillLevelFromScore(8.9)).toBe(5)
    expect(skillLevelFromScore(9)).toBe(6)
    expect(skillLevelFromScore(10)).toBe(6)
  })

  it('gir 3 til den som ikke er vurdert ennå', () => {
    expect(skillLevelFromScore(NEUTRAL_SCORE)).toBe(3)
    expect(skillLevelFromScore(scoreFromRatings([]))).toBe(3)
    expect(skillLevelFromScore(null)).toBe(3)
  })

  it('flytter seg med vurderingene etter showet', () => {
    expect(skillLevelFromScore(scoreFromRatings(['strong']))).toBe(4)
    expect(skillLevelFromScore(scoreFromRatings(['strong', 'strong']))).toBe(5)
    expect(skillLevelFromScore(scoreFromRatings(['strong', 'strong', 'strong']))).toBe(6)
    expect(skillLevelFromScore(scoreFromRatings(['weak']))).toBe(2)
    expect(skillLevelFromScore(scoreFromRatings(['weak', 'weak']))).toBe(1)
  })

  it('slipper inn tallet og alt over', () => {
    expect(meetsSkillLevel(2, null)).toBe(true)
    expect(meetsSkillLevel(2, 1)).toBe(true)
    expect(meetsSkillLevel(5, 3)).toBe(true)
    expect(meetsSkillLevel(5, 4)).toBe(false)
    expect(meetsSkillLevel(6, 4)).toBe(true)
    expect(meetsSkillLevel(8.9, 6)).toBe(false)
    expect(meetsSkillLevel(9, 6)).toBe(true)
  })

  it('navngir minstekravet som «tallet eller høyere»', () => {
    expect(SKILL_LEVELS.map(skillRequirementLabel)).toEqual([
      '1 or higher', '2 or higher', '3 or higher', '4 or higher', '5 or higher', '6',
    ])
  })

  it('leser tallet fra skjemaet og databasen, og ingenting annet', () => {
    expect(toSkillLevel('4')).toBe(4)
    expect(toSkillLevel(6)).toBe(6)
    expect(toSkillLevel('')).toBeNull()
    expect(toSkillLevel('7')).toBeNull()
    expect(toSkillLevel('medium')).toBeNull()
    expect(toSkillLevel(2.5)).toBeNull()
  })
})

describe('den globale scoren', () => {
  it('er tom når ingen klubb har vurdert komikeren', () => {
    expect(globalScore([])).toEqual({ score: null, reviewCount: 0, clubCount: 0 })
    expect(globalScore([{ score: 5, reviewCount: 0 }])).toEqual({ score: null, reviewCount: 0, clubCount: 0 })
  })

  it('vekter hver klubb med hvor mange vurderinger den har gitt', () => {
    // (8 × 3 + 2 × 1) / 4 = 6,5 — ikke det uvektede snittet 5,0.
    expect(globalScore([{ score: 8, reviewCount: 3 }, { score: 2, reviewCount: 1 }])).toEqual({
      score: 6.5,
      reviewCount: 4,
      clubCount: 2,
    })
  })

  it('tar ikke med klubber som bare står på nøytrale 5,0 uten vurderinger', () => {
    expect(globalScore([{ score: 9, reviewCount: 2 }, { score: 5, reviewCount: 0 }])).toEqual({
      score: 9,
      reviewCount: 2,
      clubCount: 1,
    })
  })

  it('runder til én desimal', () => {
    expect(globalScore([{ score: 8.3, reviewCount: 2 }, { score: 6.7, reviewCount: 1 }]).score).toBe(7.8)
  })
})

describe('skill level set by the club', () => {
  it('follows the score when the club has not set it', () => {
    expect(effectiveSkillLevel(5, null)).toBe(3)
    expect(effectiveSkillLevel(8.3, undefined)).toBe(5)
  })

  it('lets the club set the level over the score, both ways', () => {
    expect(effectiveSkillLevel(5, 6)).toBe(6)
    expect(effectiveSkillLevel(8.3, 2)).toBe(2)
  })

  it('ignores a value that is not a level', () => {
    expect(effectiveSkillLevel(5, 'medium' as never)).toBe(3)
    expect(effectiveSkillLevel(5, 7 as never)).toBe(3)
  })

  it('uses the club level against the spot minimum', () => {
    expect(meetsSkillLevel(5, 5)).toBe(false)
    expect(meetsSkillLevel(5, 5, 5)).toBe(true)
    expect(meetsSkillLevel(8.3, 4, 3)).toBe(false)
    expect(meetsSkillLevel(2, null, 1)).toBe(true)
  })

  it('ranks a club-set level by the middle of that level, and Auto by the score', () => {
    expect(rankingScore(6.2, null)).toBe(6.2)
    expect(rankingScore(5, 6)).toBe(9.5)
    expect(rankingScore(9.8, 3)).toBe(5)
    // Midten av hvert nivå gir samme nivå tilbake.
    for (const level of SKILL_LEVELS) expect(skillLevelFromScore(rankingScore(0, level))).toBe(level)
  })
})
