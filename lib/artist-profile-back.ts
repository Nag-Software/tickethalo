/**
 * Hvor «tilbake» på komikerprofilen fører.
 *
 * Siden som lenker til profilen sender med sin egen adresse i `back` —
 * Discover med søk, filtre og side, et show med fanen, eller My comedians med
 * filteret — så knappen virker som tilbakeknappen i nettleseren. Uten `back`
 * fører den til My comedians.
 *
 * Bare de sidene godtas, og adressen bygges på nytt av stien og søket: `back`
 * kommer fra URL-en, og en åpen lenke videre ville latt hvem som helst lage
 * en profil-lenke som sender klubben et annet sted.
 */

const FALLBACK = { href: '/admin-app/artists', label: 'My comedians' }

const SHOW_TAB_LABELS: Record<string, string> = {
  lineup: 'Lineup',
  submissions: 'Applications',
}

function backLabel(pathname: string, params: URLSearchParams): string | null {
  if (pathname === '/admin-app/discover') return 'Discover'
  if (pathname === '/admin-app/artists') return 'My comedians'
  if (/^\/admin-app\/shows\/[0-9a-f-]{36}$/i.test(pathname)) {
    return SHOW_TAB_LABELS[params.get('tab') ?? ''] ?? 'Show'
  }
  return null
}

export function profileBackLink(back: string | undefined): { href: string; label: string } {
  // Bare en sti på samme side: ikke «//evil.test», «https://…» eller «javascript:».
  if (!back || !back.startsWith('/') || back.startsWith('//') || back.includes('\\')) return FALLBACK

  let url: URL
  try {
    url = new URL(back, 'http://tickethalo.local')
  } catch {
    return FALLBACK
  }
  if (url.origin !== 'http://tickethalo.local') return FALLBACK

  const label = backLabel(url.pathname, url.searchParams)
  if (!label) return FALLBACK
  return { href: `${url.pathname}${url.search}`, label }
}

/** Lenken til en komikerprofil, med siden man kommer fra som `back`. */
export function artistProfileHref(artistId: string, back?: string): string {
  const path = `/admin-app/artists/${artistId}`
  return back ? `${path}?back=${encodeURIComponent(back)}` : path
}
