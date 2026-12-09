'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { decideSpotWithdrawal } from '@/lib/spot-withdrawal'

/**
 * Klubbens svar fra e-posten: «yes» = book en ny komiker, «no» = la plassen
 * stå. Tokenet er tilgangen, som på bookingtilbudet.
 */
export async function decideSpotWithdrawalAction(formData: FormData) {
  const token = String(formData.get('token') ?? '')
  const answer = String(formData.get('answer') ?? '')
  if (!token || (answer !== 'yes' && answer !== 'no')) redirect('/')

  let result: string
  try {
    const outcome = await decideSpotWithdrawal(token, answer === 'yes' ? 'rebook' : 'keep')
    result = outcome.result
    if ('showId' in outcome) {
      revalidatePath(`/admin-app/shows/${outcome.showId}`)
      revalidatePath('/admin-app/bookings')
    }
  } catch (error) {
    console.error('[SpotWithdrawal] Decision failed:', error)
    result = 'error'
  }
  redirect(`/spot-withdrawal/${token}?result=${result}`)
}
