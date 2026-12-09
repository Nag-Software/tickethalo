/**
 * Hvor «tilbake» på profilen fører. Discover sender med sin egen adresse
 * (søk, filtre og side) i `back`, så man kommer tilbake til side 2 og ikke
 * til klubbens egne komikere. Bare Discover godtas: `back` kommer fra URL-en,
 * og en åpen lenke videre ville latt hvem som helst lage en profil-lenke som
 * sender klubben et annet sted.
 */
export function profileBackLink(back: string | undefined) {
  if (back && (back === '/admin-app/discover' || back.startsWith('/admin-app/discover?'))) {
    return { href: back, label: 'Discover' }
  }
  return { href: '/admin-app/artists', label: 'Comedians' }
}
