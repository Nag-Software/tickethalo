// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { profileBackLink } from '@/lib/artist-profile-back'

describe('back link on the comedian profile', () => {
  it('goes back to Discover with its search, filters and page', () => {
    expect(profileBackLink('/admin-app/discover?city=Oslo&page=2')).toEqual({
      href: '/admin-app/discover?city=Oslo&page=2',
      label: 'Discover',
    })
    expect(profileBackLink('/admin-app/discover')).toEqual({ href: '/admin-app/discover', label: 'Discover' })
  })

  it('goes to the club’s comedians when there is nothing to go back to', () => {
    expect(profileBackLink(undefined)).toEqual({ href: '/admin-app/artists', label: 'Comedians' })
  })

  it('never sends the club anywhere but Discover', () => {
    for (const back of ['https://evil.test', '//evil.test', '/admin-app/discoverx', '/admin-app/settings', 'javascript:alert(1)']) {
      expect(profileBackLink(back).href).toBe('/admin-app/artists')
    }
  })
})
