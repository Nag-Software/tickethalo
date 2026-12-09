import { lookupCountry } from '@/lib/geo'

const GEO_COUNTRY_HEADERS = ['x-vercel-ip-country', 'cf-ipcountry']

export async function GET(request: Request) {
  const code = GEO_COUNTRY_HEADERS
    .map((header) => request.headers.get(header))
    .find((value) => value?.trim())
    ?.trim()
    .toUpperCase()

  return Response.json(
    { country: code ? lookupCountry(code)?.code ?? null : null },
    { headers: { 'Cache-Control': 'private, no-store' } }
  )
}
