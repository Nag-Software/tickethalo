'use client'

import { CopyLink } from '@/components/admin/copy-link'

/**
 * Klubbens invitasjonslenke, på My comedians og My club. Se lib/club-invite.ts.
 *
 * «Reset link» er tatt bort (ClickUp «Comedians», 2026-12-09): én fast lenke
 * klubben kan dele overalt, uten at gamle innlegg slutter å virke.
 */
export function InviteLinkCard({ url, joined }: { url: string; joined: number }) {
  return (
    <div className="rounded-2xl border bg-card p-5">
      <CopyLink
        url={url}
        label="Invite link"
        hint={
          <>
            Comedians who sign up or log in through this link join your roster. They still show up in Discover
            comedians for other clubs.
            {joined > 0 && ` ${joined} ${joined === 1 ? 'comedian has' : 'comedians have'} joined via your link.`}
          </>
        }
      />
    </div>
  )
}
