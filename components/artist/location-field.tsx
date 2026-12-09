'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, MapPin } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import {
  COUNTRIES,
  FEATURED_COUNTRY_CODES,
  PLACES,
  countryFromName,
  foldName,
  lookupCountry,
  lookupPlace,
  searchPlaces,
  type CountryCode,
  type Place,
} from '@/lib/geo'

export interface SelectedLocation {
  city: string
  country: string
}

/**
 * Startlisten før man skriver. Ikke bare de første norske byene: en dansk
 * komiker som bare ser Oslo, Bergen og Trondheim tror velgeren er norsk-only.
 */
const STARTER_PLACES: Place[] = ['Oslo', 'Bergen', 'Trondheim', 'Stockholm', 'København', 'London']
  .map((name) => lookupPlace(name))
  .filter((place): place is Place => Boolean(place))

const FEATURED_COUNTRIES = FEATURED_COUNTRY_CODES.flatMap((code) => lookupCountry(code) ?? [])

/** Ingen rad er markert før man har skrevet noe — se `onKeyDown`. */
const NO_ROW = -1

/**
 * Stedvelger for skjema — skjemautgaven av `components/public/location-picker`.
 *
 * Den offentlige velgeren er bygget for filtrering: den teller show per by,
 * har en «alle steder»-rad og skriver til en URL-parameter. Ingenting av det
 * gir mening i et registreringsskjema, så dette er en egen komponent i stedet
 * for enda et sett props på den andre.
 *
 * Rask fordi den må være det: `PLACES` er en lokal tabell på ~120 byer, så
 * hvert tastetrykk er et array-søk i minnet — ingen nettverkskall eller
 * debounce mens man søker. Landforslaget hentes én gang fra IP-geo-headeren.
 */
export function LocationField({
  value,
  onChange,
  id = 'location',
}: {
  value: SelectedLocation | null
  onChange: (location: SelectedLocation) => void
  id?: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [detectedCountry, setDetectedCountry] = useState<CountryCode | null>(null)
  const [activeIndex, setActiveIndex] = useState(NO_ROW)
  const [showScrollIndicator, setShowScrollIndicator] = useState(false)
  const [pickCountry, setPickCountry] = useState(false)
  /** Landet valgt i lista, før det bekreftes — se «Use» under. */
  const [otherCountry, setOtherCountry] = useState('')
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const controller = new AbortController()

    void fetch('/api/geo/country', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Country lookup failed (${response.status})`)
        const data: unknown = await response.json()
        const country =
          typeof data === 'object' && data !== null && 'country' in data ? data.country : null
        if (!controller.signal.aborted) {
          setDetectedCountry(typeof country === 'string' ? lookupCountry(country)?.code ?? null : null)
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        console.error('[LocationField] Could not detect visitor country:', error)
        setDetectedCountry(null)
      })

    return () => controller.abort()
  }, [])

  // Location skal være en by. Skriver man et land («Norway», «Norge»), vises
  // byene i landet i stedet, og landet kan ikke brukes som by.
  const typedCountry = useMemo(() => countryFromName(query), [query])

  // Vis byene i IP-landet først, deretter resten. PLACES er sortert med de
  // største byene først innen hvert land.
  const rows = useMemo<Place[]>(
    () => {
      if (typedCountry) return PLACES.filter((place) => place.country === typedCountry.code)

      const rankedPlaces = detectedCountry
        ? [
            ...PLACES.filter((place) => place.country === detectedCountry),
            ...PLACES.filter((place) => place.country !== detectedCountry),
          ]
        : [
            ...STARTER_PLACES,
            ...PLACES.filter((place) => !STARTER_PLACES.includes(place)),
          ]

      return query.trim() ? searchPlaces(query, rankedPlaces, 8) : rankedPlaces
    },
    [detectedCountry, query, typedCountry]
  )

  // Treffet øverst er markert mens man skriver, så Enter tar det. Uten søk
  // er ingenting markert: Enter i et tomt felt valgte før Oslo, og et trykk
  // på feil rad i startlisten ga Bergen til folk som ikke bor der.
  const onQueryChange = (next: string) => {
    setQuery(next)
    // Et landnavn gir byene i landet, men ingen av dem er valgt: Enter skal
    // ikke gi Oslo til den som skrev «Norway».
    setActiveIndex(next.trim() && !countryFromName(next) ? 0 : NO_ROW)
    setPickCountry(false)
  }

  const onOpenChange = (next: boolean) => {
    setOpen(next)
    if (!next) {
      setQuery('')
      setActiveIndex(NO_ROW)
      setPickCountry(false)
      setOtherCountry('')
    }
  }

  const select = (place: Place) => {
    onChange({ city: place.name, country: place.country })
    onOpenChange(false)
  }

  // Byen står ikke i listen: behold det de skrev og la dem velge landet.
  const selectUnlisted = (country: CountryCode) => {
    const city = query.trim().replace(/\s+/g, ' ')
    if (!city || countryFromName(city)) return
    onChange({ city, country })
    onOpenChange(false)
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (rows.length === 0) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((index) => (index + 1) % rows.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      // Fra «ingenting markert» (-1) går pil opp til siste rad, ikke nest siste.
      setActiveIndex((index) => (index <= 0 ? rows.length - 1 : index - 1))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const place = activeIndex === NO_ROW ? undefined : rows[activeIndex]
      if (place) select(place)
    }
  }

  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex])

  useEffect(() => {
    const list = listRef.current
    setShowScrollIndicator(
      Boolean(list && list.scrollTop + list.clientHeight < list.scrollHeight)
    )
  }, [open, rows])

  const onListScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const list = event.currentTarget
    setShowScrollIndicator(list.scrollTop + list.clientHeight < list.scrollHeight)
  }

  const countryName = value ? lookupCountry(value.country)?.name ?? value.country : null

  return (
    <>
      {/* Skjemaet postes som vanlig multipart-form, så verdien må ligge i DOM. */}
      <input type="hidden" name="city" value={value?.city ?? ''} />
      <input type="hidden" name="country" value={value?.country ?? ''} />

      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogTrigger asChild>
          <button
            id={id}
            type="button"
            aria-label={value ? `Location: ${value.city}. Change` : 'Choose location'}
            className={cn(
              'flex h-11 w-full items-center gap-2 rounded-xl bg-[var(--ev-bg)] px-3.5 text-left text-[14px]',
              'outline-none ring-1 ring-inset ring-[var(--ev-line)] transition-[box-shadow]',
              'focus-visible:ring-2 focus-visible:ring-[var(--ev-accent-fill)]'
            )}
          >
            <MapPin className="size-4 shrink-0 text-[var(--ev-faint)]" aria-hidden />
            <span className={cn('min-w-0 flex-1 truncate', !value && 'text-[var(--ev-faint)]')}>
              {value ? `${value.city}, ${countryName}` : 'Select City'}
            </span>
            <ChevronDown
              className={cn('size-4 shrink-0 text-[var(--ev-faint)] transition-transform', open && 'rotate-180')}
              aria-hidden
            />
          </button>
        </DialogTrigger>

        <DialogContent
          showCloseButton
          className="top-[43%] flex max-h-[calc(100dvh-2rem)] w-[min(20rem,calc(100vw-2rem))] max-w-none flex-col gap-2 overflow-hidden rounded-2xl bg-[var(--ev-bg)] p-3 text-[var(--ev-text)] ring-1 ring-[var(--ev-line-strong)]"
        >
          <DialogTitle className="text-[14px] font-semibold">Choose a city</DialogTitle>
          <DialogDescription className="sr-only">
            Search for a city or select one from the list. Cities in your country appear first.
          </DialogDescription>
          <label htmlFor={`${id}-search`} className="sr-only">
            Search for a city
          </label>
          <input
            id={`${id}-search`}
            type="text"
            role="combobox"
            aria-expanded
            aria-controls={`${id}-results`}
            aria-autocomplete="list"
            autoComplete="off"
            placeholder="Search by city..."
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={onKeyDown}
            className="h-10 w-full shrink-0 rounded-xl bg-transparent px-3 text-[16px] outline-none ring-2 ring-inset ring-[var(--ev-line)] transition-[box-shadow] placeholder:text-[var(--ev-faint)] focus:ring-[var(--ev-accent-fill)] sm:text-[14px]"
          />

          {typedCountry && (
            <p role="status" className="px-1 text-[11px] text-[var(--ev-muted)]">
              {rows.length > 0
                ? `${typedCountry.name} is a country. Choose your city:`
                : `${typedCountry.name} is a country. Type the name of your city.`}
            </p>
          )}

          {rows.length > 0 && (
            <div className="relative">
              <div
                id={`${id}-results`}
                ref={listRef}
                role="listbox"
                aria-label="Cities"
                onScroll={onListScroll}
                className="max-h-56 overflow-y-auto rounded-xl pr-1 [scrollbar-color:var(--ev-line-strong)_var(--ev-card)] [scrollbar-width:thin]"
              >
                {rows.map((place, index) => {
                  const active = index === activeIndex
                  const selected =
                    value != null &&
                    foldName(value.city) === foldName(place.name) &&
                    value.country === place.country

                  return (
                    <button
                      key={`${place.country}:${place.name}`}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      data-active={active}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => select(place)}
                      className={cn(
                        'flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors',
                        active ? 'bg-[var(--ev-card-hover)]' : 'bg-transparent'
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium">{place.name}</span>
                        <span className="block truncate text-[11px] text-[var(--ev-faint)]">
                          {place.region} · {lookupCountry(place.country)?.name ?? place.country}
                        </span>
                      </span>
                      {selected && <Check className="size-4 shrink-0 text-[var(--ev-accent)]" aria-hidden />}
                    </button>
                  )
                })}
              </div>
              {showScrollIndicator && (
                <span
                  aria-hidden
                  className="pointer-events-none absolute bottom-1 right-1 rounded-full bg-[var(--ev-bg)]/95 p-1 text-[var(--ev-muted)] shadow-sm ring-1 ring-[var(--ev-line)]"
                >
                  <ChevronDown className="size-3" />
                </span>
              )}
            </div>
          )}

          {query.trim() && !typedCountry && rows.length > 0 && !pickCountry && (
            <button
              type="button"
              onClick={() => setPickCountry(true)}
              className="cursor-pointer self-start px-1 text-[11px] text-[var(--ev-muted)] underline underline-offset-2 hover:text-[var(--ev-text)]"
            >
              My city isn&apos;t listed
            </button>
          )}

          {query.trim() && !typedCountry && (rows.length === 0 || pickCountry) && (
            <div className="grid shrink-0 gap-2 px-1">
              <p className="text-[11px] text-[var(--ev-muted)]">
                {`Use “${query.trim()}” and pick the country it's in:`}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {FEATURED_COUNTRIES.map((country) => (
                  <button
                    key={country.code}
                    type="button"
                    onClick={() => selectUnlisted(country.code)}
                    className="cursor-pointer rounded-full px-2.5 py-1 text-[11px] ring-1 ring-inset ring-[var(--ev-line)] transition-colors hover:bg-[var(--ev-card-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ev-accent-fill)]"
                  >
                    {country.name}
                  </button>
                ))}
              </div>
              {/* Resten av verden — en liste, ikke 250 knapper. */}
              <label htmlFor={`${id}-country`} className="sr-only">
                Another country
              </label>
              {/* 16px: alt mindre får iOS Safari til å zoome inn ved fokus. */}
              {/* Valget lagres først med «Use»: en lukket select bytter verdi når
                  man skriver eller bruker piltastene, så «P» for Polen ville
                  lagret Pakistan med en gang. */}
              <div className="flex gap-2">
                <select
                  id={`${id}-country`}
                  value={otherCountry}
                  onChange={(event) => setOtherCountry(event.target.value)}
                  className="h-10 min-w-0 flex-1 cursor-pointer rounded-xl bg-transparent px-3 text-[16px] outline-none ring-1 ring-inset ring-[var(--ev-line)] focus:ring-2 focus:ring-[var(--ev-accent-fill)] sm:text-[13px]"
                >
                  <option value="" disabled>
                    Another country…
                  </option>
                  {COUNTRIES.map((country) => (
                    <option key={country.code} value={country.code}>
                      {country.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!lookupCountry(otherCountry)}
                  onClick={() => {
                    const country = lookupCountry(otherCountry)
                    if (country) selectUnlisted(country.code)
                  }}
                  className="h-10 shrink-0 cursor-pointer rounded-xl px-4 text-[13px] font-medium ring-1 ring-inset ring-[var(--ev-line-strong)] transition-colors hover:bg-[var(--ev-card-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ev-accent-fill)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Use
                </button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
