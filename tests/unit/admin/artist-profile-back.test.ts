// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { artistProfileHref, profileBackLink } from '@/lib/artist-profile-back'

const SHOW = '/admin-app/shows/5f0c6c2e-1d2b-4c1e-9a43-2d4f1b7d9e10'

describe('back link on the comedian profile', () => {
  it('goes back to Discover with its search, filters and page', () => {
    expect(profileBackLink('/admin-app/discover?city=Oslo&page=2')).toEqual({
      href: '/admin-app/discover?city=Oslo&page=2',
      label: 'Discover',
    })
    expect(profileBackLink('/admin-app/discover')).toEqual({ href: '/admin-app/discover', label: 'Discover' })
  })

  it('goes back to the show tab the profile was opened from', () => {
    expect(profileBackLink(`${SHOW}?tab=submissions`)).toEqual({ href: `${SHOW}?tab=submissions`, label: 'Applications' })
    expect(profileBackLink(`${SHOW}?tab=lineup`)).toEqual({ href: `${SHOW}?tab=lineup`, label: 'Lineup' })
    expect(profileBackLink(SHOW)).toEqual({ href: SHOW, label: 'Show' })
  })

  it('goes back to My comedians with the filter and page', () => {
    expect(profileBackLink('/admin-app/artists?filter=guest&page=2')).toEqual({
      href: '/admin-app/artists?filter=guest&page=2',
      label: 'My comedians',
    })
  })

  it('goes to My comedians when there is nothing to go back to', () => {
    expect(profileBackLink(undefined)).toEqual({ href: '/admin-app/artists', label: 'My comedians' })
  })

  it('never sends the club anywhere outside these pages', () => {
    for (const back of [
      'https://evil.test',
      '//evil.test',
      '/\\evil.test',
      '/admin-app/discoverx',
      '/admin-app/settings',
      '/admin-app/shows/not-a-show',
      'javascript:alert(1)',
    ]) {
      expect(profileBackLink(back).href).toBe('/admin-app/artists')
    }
  })

  it('builds the profile link with the page it came from', () => {
    expect(artistProfileHref('abc')).toBe('/admin-app/artists/abc')
    expect(artistProfileHref('abc', '/admin-app/discover?page=2')).toBe('/admin-app/artists/abc?back=%2Fadmin-app%2Fdiscover%3Fpage%3D2')
  })
})
