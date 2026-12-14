import type { EnergyLevel, RequirementEnergy } from '@/types/database'

/**
 * Energy-valgene: fire på en plass, tre på en komiker (Tom, ClickUp
 * «Line Up fane»). «uncertain» står i databasen på gamle rader, men tas
 * ikke imot fra skjemaene lenger. Se migrasjon 109.
 */
export const REQUIREMENT_ENERGIES = ['any', 'high', 'medium', 'low'] as const satisfies readonly RequirementEnergy[]
export const COMEDIAN_ENERGIES = ['high', 'medium', 'low'] as const satisfies readonly EnergyLevel[]

/** Plassens energy fra et skjema. Ukjent eller tomt blir «any». */
export function requirementEnergyFrom(value: unknown): RequirementEnergy {
  return (REQUIREMENT_ENERGIES as readonly string[]).includes(String(value)) ? (value as RequirementEnergy) : 'any'
}

/** Komikerens energy fra et skjema. Tomt nullstiller; ukjent avvises. */
export function comedianEnergyFrom(value: unknown): EnergyLevel | null {
  const text = String(value ?? '')
  if (text === '') return null
  if (!(COMEDIAN_ENERGIES as readonly string[]).includes(text)) throw new Error('Choose High, Medium or Low energy.')
  return text as EnergyLevel
}
