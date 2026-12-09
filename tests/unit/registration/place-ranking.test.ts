import { describe, expect, it } from 'vitest'
import { PLACES, placePopulation, rankPlaces, searchPlaces } from '@/lib/geo'
import { PLACE_POPULATION } from '@/lib/place-population'

const names = (places: { name: string }[]) => places.map((place) => place.name)

// Stedvelgeren sorterer etter størrelse, vektet mot landet IP-en peker på
// (ClickUp «Registreringsskjema artist - location»).
describe('place ranking in the location picker', () => {
  it('has a population for every place', () => {
    const missing = PLACES.filter((place) => !(`${place.country}:${place.name}` in PLACE_POPULATION))
    expect(names(missing)).toEqual([])
  })

  it('puts the biggest cities of the visitor country first', () => {
    const ranked = names(rankPlaces(PLACES, 'NO'))
    expect(ranked.slice(0, 4)).toEqual(['Oslo', 'Bergen', 'Trondheim', 'Stavanger'])

    const denmark = names(rankPlaces(PLACES, 'DK'))
    expect(denmark.slice(0, 2)).toEqual(['København', 'Aarhus'])

    const britain = names(rankPlaces(PLACES, 'GB'))
    expect(britain[0]).toBe('London')
  })

  it('keeps sizeable home towns ahead of big foreign cities', () => {
    const ranked = rankPlaces(PLACES, 'NO')
    const newYork = ranked.findIndex((place) => place.name === 'New York')
    const homeAboveNewYork = ranked.slice(0, newYork)
    for (const place of PLACES.filter((p) => p.country === 'NO' && placePopulation(p) >= 20_000)) {
      expect(homeAboveNewYork).toContain(place)
    }
  })

  it('weighs the size, so Stockholm beats the smallest Norwegian towns', () => {
    const ranked = names(rankPlaces(PLACES, 'NO'))
    expect(ranked.indexOf('Stockholm')).toBeLessThan(ranked.indexOf('Leknes'))
  })

  it('lifts the Nordic capitals when the country is unknown', () => {
    const ranked = names(rankPlaces(PLACES, null)).slice(0, 4)
    expect(ranked).toEqual(expect.arrayContaining(['Stockholm', 'København', 'Helsinki', 'Oslo']))
  })

  it('keeps the weighting while searching', () => {
    expect(names(searchPlaces('ber', rankPlaces(PLACES, 'NO'), 8, 'given'))[0]).toBe('Bergen')
    expect(names(searchPlaces('ber', rankPlaces(PLACES, 'DE'), 8, 'given'))[0]).toBe('Berlin')
    expect(names(searchPlaces('sandnes', rankPlaces(PLACES, 'NO'), 8, 'given'))[0]).toBe('Sandnes')
  })
})
