import { NextResponse } from 'next/server'
import { isAuthorizedCronRequest } from '@/lib/cron-auth'
import { releaseHeldShows } from '@/lib/booking-engine'
import { runAutomaticBookingForShow } from '@/lib/actions/booking'

export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * Sender tilbudene på show der ventetiden etter Start booking er ute.
 *
 * Start booking venter ti minutter før motoren sender noe (migrasjon 108).
 * Denne ruten kjøres hvert femte minutt fra GitHub Actions
 * (`.github/workflows/run-automation.yml`) og tar showene der tiden er ute.
 * Showene kjøres etter hverandre, ikke samtidig: da ser hvert show
 * tilbudene det forrige nettopp sendte, og taket på åpne tilbud per komiker
 * holder.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const showIds = await releaseHeldShows()
  let offersSent = 0
  for (const showId of showIds) {
    try {
      const result = await runAutomaticBookingForShow(showId)
      offersSent += result.booking.offersCreated
    } catch (error) {
      console.error(`[cron/booking-release] Show ${showId} failed:`, error)
    }
  }

  if (showIds.length > 0) {
    console.log(`[cron/booking-release] ${showIds.length} shows released · ${offersSent} offers sent`)
  }
  return NextResponse.json({ shows: showIds.length, offersSent })
}
