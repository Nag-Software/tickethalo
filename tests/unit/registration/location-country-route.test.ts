import { describe, expect, it } from 'vitest'
import { GET } from '@/app/api/geo/country/route'

describe('GET /api/geo/country', () => {
  it('returns the country code supplied by the deployment geo header', async () => {
    const response = await GET(
      new Request('https://tickethalo.test/api/geo/country', {
        headers: { 'x-vercel-ip-country': 'se' },
      })
    )

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ country: 'SE' })
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('does not return unsupported or missing country codes', async () => {
    const response = await GET(
      new Request('https://tickethalo.test/api/geo/country', {
        headers: { 'x-vercel-ip-country': 'ZZ' },
      })
    )

    await expect(response.json()).resolves.toEqual({ country: null })
  })
})
