'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Languages as LanguagesIcon } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { LANGUAGES, formatLanguageSummary, languageMatches, type LanguageCode } from '@/lib/languages'

/**
 * Flervalg av språk, som nedtrekk.
 *
 * Ikke `<select multiple>`: den krever ctrl-klikk for å velge mer enn ett,
 * noe nesten ingen vet, og er tilnærmet ubrukelig på mobil.
 *
 * Listen er rundt 60 språk, så den har et søkefelt øverst. Valgte språk
 * står først, så det man har huket av ikke forsvinner langt ned i listen.
 *
 * Ikke tretten chips på rad heller — det ble en vegg av knapper for et felt
 * de fleste svarer «norsk» på. Valgene ligger bak samme slags knapp som
 * stedvelgeren, og det valgte oppsummeres i knappen, så feltet tar én linje
 * uansett hvor mange språk som er huket av.
 */
export function LanguageField({
  value,
  onChange,
  suggestedFrom,
  id = 'language',
}: {
  value: LanguageCode[]
  onChange: (next: LanguageCode[]) => void
  /** Landet forslaget kom fra, så forhåndsvalget ikke ser tilfeldig ut. */
  suggestedFrom?: string | null
  id?: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [showScrollIndicator, setShowScrollIndicator] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)

  // Rekkefølgen fryses når popupen åpnes: flyttet et språk seg til toppen i
  // det man huket det av, ville raden hoppe bort under fingeren.
  const [pinned, setPinned] = useState<LanguageCode[]>([])
  const onOpenChange = (next: boolean) => {
    setOpen(next)
    setQuery('')
    if (next) setPinned(value)
  }

  const rows = useMemo(() => {
    const ordered = [
      ...LANGUAGES.filter((language) => pinned.includes(language.code)),
      ...LANGUAGES.filter((language) => !pinned.includes(language.code)),
    ]
    return ordered.filter((language) => languageMatches(language, query))
  }, [pinned, query])

  const toggle = (code: LanguageCode) => {
    onChange(value.includes(code) ? value.filter((item) => item !== code) : [...value, code])
  }

  useEffect(() => {
    const list = listRef.current
    setShowScrollIndicator(
      Boolean(list && list.scrollTop + list.clientHeight < list.scrollHeight)
    )
  }, [open, value, rows])

  const onListScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const list = event.currentTarget
    setShowScrollIndicator(list.scrollTop + list.clientHeight < list.scrollHeight)
  }

  const summary = formatLanguageSummary(value)

  return (
    <div className="space-y-1.5">
      {/* Vanlig form-post, så hvert valgte språk trenger sitt eget felt. */}
      {value.map((code) => (
        <input key={code} type="hidden" name="language" value={code} />
      ))}

      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogTrigger asChild>
          <button
            id={id}
            type="button"
            aria-label={summary ? `Language: ${summary}. Change` : 'Select languages'}
            className={cn(
              'flex h-11 w-full items-center gap-2 rounded-xl bg-[var(--ev-bg)] px-3.5 text-left text-[14px]',
              'outline-none ring-1 ring-inset ring-[var(--ev-line)] transition-[box-shadow]',
              'focus-visible:ring-2 focus-visible:ring-[var(--ev-accent-fill)]'
            )}
          >
            <LanguagesIcon className="size-4 shrink-0 text-[var(--ev-faint)]" aria-hidden />
            <span className={cn('min-w-0 flex-1 truncate', !summary && 'text-[var(--ev-faint)]')}>
              {summary || 'Select Languages'}
            </span>
            {value.length > 1 && (
              <span className="shrink-0 rounded-full bg-[var(--ev-card-hover)] px-2 py-0.5 text-[12px] tabular-nums text-[var(--ev-muted)]">
                {value.length}
              </span>
            )}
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
          <DialogTitle className="text-[14px] font-semibold">Choose languages</DialogTitle>
          <DialogDescription className="sr-only">
            Select all languages you can perform in.
          </DialogDescription>
          <label htmlFor={`${id}-search`} className="sr-only">
            Search for a language
          </label>
          <input
            id={`${id}-search`}
            type="search"
            autoComplete="off"
            placeholder="Search languages..."
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="h-10 w-full shrink-0 rounded-xl bg-transparent px-3 text-[16px] outline-none ring-2 ring-inset ring-[var(--ev-line)] transition-[box-shadow] placeholder:text-[var(--ev-faint)] focus:ring-[var(--ev-accent-fill)] sm:text-[14px]"
          />
          <div className="relative">
            <div
              ref={listRef}
              role="group"
              aria-label="Languages"
              onScroll={onListScroll}
              // Høyere enn før (14rem): med rundt 60 språk viste den bare
              // en håndfull om gangen. Krymper på lave skjermer, så
              // popupen alltid får plass.
              className="max-h-[min(26rem,calc(100dvh-12rem))] overflow-y-auto rounded-xl pr-1 [scrollbar-color:var(--ev-line-strong)_var(--ev-card)] [scrollbar-width:thin]"
            >
              {rows.length === 0 && (
                <p className="px-2.5 py-2 text-[13px] text-[var(--ev-muted)]">No language matches “{query.trim()}”.</p>
              )}
              {rows.map((language) => {
                const checked = value.includes(language.code)
                return (
                  <button
                    key={language.code}
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    onClick={() => toggle(language.code)}
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] transition-colors hover:bg-[var(--ev-card-hover)]"
                  >
                    <span
                      className={cn(
                        'grid size-4 shrink-0 place-content-center rounded border transition-colors',
                        checked
                          ? 'border-[var(--ev-accent-fill)] bg-[var(--ev-accent-fill)] text-[var(--ev-accent-ink)]'
                          : 'border-[var(--ev-line-strong)]'
                      )}
                      aria-hidden
                    >
                      {checked && <Check className="size-3" />}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{language.label}</span>
                    <span className="shrink-0 text-[11px] text-[var(--ev-faint)]">{language.native}</span>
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
        </DialogContent>
      </Dialog>

      {suggestedFrom && (
        <p className="text-[12px] text-[var(--ev-faint)]">
          Suggested from {suggestedFrom}. Change it if you perform in other languages.
        </p>
      )}
    </div>
  )
}
