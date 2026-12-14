import { describe, expect, it } from 'vitest'
import { comedianEnergyFrom, requirementEnergyFrom } from '@/lib/energy'
import { requirementBlocker } from '@/lib/booking-rules'
import type { EnergyLevel } from '@/types/database'

/**
 * ClickUp «Line Up fane»: Energy med fire valg — Any, High, Medium, Low —
 * på plassene og på komikerprofilene. Migrasjon 109.
 */

function comedian(energy: EnergyLevel | null) {
  return { admin_energy_level: energy, gender: null, category: ['Host'], score: 5 }
}

function spot(energy: string) {
  return { role_name: 'Host', energy_level: energy, required_gender: 'any', min_skill: null }
}

describe('energy on a spot', () => {
  it('books only medium comedians on a medium spot', () => {
    expect(requirementBlocker(comedian('medium'), spot('medium'))).toBeNull()
    expect(requirementBlocker(comedian('high'), spot('medium'))).toBe('energy')
    expect(requirementBlocker(comedian(null), spot('medium'))).toBe('energy')
  })

  it('lets every energy in on an any spot', () => {
    for (const energy of ['high', 'medium', 'low', null] as const) {
      expect(requirementBlocker(comedian(energy), spot('any'))).toBeNull()
    }
  })
})

describe('reading energy from a form', () => {
  it('takes the four spot values and falls back to any', () => {
    expect(requirementEnergyFrom('medium')).toBe('medium')
    expect(requirementEnergyFrom('high')).toBe('high')
    expect(requirementEnergyFrom('uncertain')).toBe('any')
    expect(requirementEnergyFrom(null)).toBe('any')
  })

  it('takes high, medium or low on a comedian, and empty clears it', () => {
    expect(comedianEnergyFrom('medium')).toBe('medium')
    expect(comedianEnergyFrom('')).toBeNull()
    expect(() => comedianEnergyFrom('loud')).toThrow()
  })
})
