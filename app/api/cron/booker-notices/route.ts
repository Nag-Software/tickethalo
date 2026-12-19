import { isAuthorizedCronRequest } from '@/lib/cron-auth'
import { sendBookerNotices } from '@/lib/booker-notices'

export const maxDuration = 60

export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  const result = await sendBookerNotices()
  return Response.json(result, { status: result.failed ? 500 : 200 })
}
