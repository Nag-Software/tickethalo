import { ShowRepeat } from '@/components/admin/show-repeat'
import { PendingButton } from '@/components/pending-button'
import Image from 'next/image'
import { AdminHeader } from '@/components/admin/admin-header'
import { ToastActionForm } from '@/components/toast-action-form'
import Link from 'next/link'
import { createAdminClient } from '@/lib/supabase/admin'
import { cloneShowAction, createShowAction } from '../actions'
import { getClubAccess } from '@/lib/club-auth'
import { CURRENCIES, normalizeCurrency } from '@/lib/currencies'
import { VenuePicker } from '@/components/admin/venue-picker'
import { clubLocations } from '@/lib/show-venue-write'
import { showVenue } from '@/lib/show-venue'
import { ArrowLeft, Copy, Ticket } from 'lucide-react'
import { FIELD_FRAME_CLASS, FIELD_TRIGGER_CLASS } from '@/components/admin/form-fields'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'

/** The currency the club sells in — the default for a new show. */
async function getClubCurrency(clubId: string | null) {
  if (!clubId) return normalizeCurrency(null)

  const db = createAdminClient()
  const { data: club } = await db.from('clubs').select('currency').eq('id', clubId).maybeSingle()
  return normalizeCurrency(club?.currency)
}

function ShowField({ name, label, ...props }: React.ComponentProps<typeof Input> & { name: string; label: string }) {
  return (
    <Field className="min-w-0 gap-1.5">
      <FieldLabel htmlFor={name}>{label}{props.required && ' *'}</FieldLabel>
      <Input id={name} name={name} className={FIELD_FRAME_CLASS} {...props} />
    </Field>
  )
}

export default async function NewShowPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string }>
}) {
  const { from } = await searchParams
  const { clubIds, selectedClubId } = await getClubAccess()
  const db = createAdminClient()
  const [clubCurrency, locations, { data: template }] = await Promise.all([
    getClubCurrency(selectedClubId),
    clubLocations(db, selectedClubId),
    from && clubIds.length
      ? db.from('shows')
          .select('id, title, start_time, end_time, venue_name, venue_address, club_location_id, capacity, currency')
          .eq('id', from).is('deleted_at', null).in('club_id', clubIds).maybeSingle()
      : { data: null },
  ])
  const { data: shows } = !template && clubIds.length
    ? await db.from('shows')
        .select('id, title, date, start_time, venue_address, venue_name, poster_url')
        .is('deleted_at', null).in('club_id', clubIds)
        .order('date', { ascending: false }).limit(200)
    : { data: [] }

  return (
    <div>
      <AdminHeader
        title={template ? 'Duplicate show' : 'New show'}
        actions={
          <Button asChild variant="ghost" size="sm">
            <Link href={template ? '/admin-app/shows/new#templates' : '/admin-app/shows'}>
              <ArrowLeft /> {template ? 'Pick another template' : 'All shows'}
            </Link>
          </Button>
        }
      />
      <div className="mx-auto max-w-4xl space-y-4 px-4 py-4 sm:px-6 sm:py-6">
        <ToastActionForm key={template?.id ?? 'new'} action={template ? cloneShowAction : createShowAction}>
          {template && <input type="hidden" name="template_id" value={template.id} />}
          <Card>
            <CardHeader>
              <CardTitle>Show details</CardTitle>
              <CardDescription>
                {template ? `Choose a new date and review the details copied from “${template.title}”.` : (
                  <>
                    Start from scratch{!!shows?.length && (
                      <> or <Link className="underline underline-offset-4 hover:text-foreground" href="#templates">use an existing show</Link></>
                    )}.
                  </>
                )}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-[2fr_1fr]">
                <ShowField name="title" label="Title" required placeholder="Friday Night Comedy" defaultValue={template?.title} />
                <ShowRepeat />
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-[2fr_1fr_1fr]">
                <div className="col-span-2 min-w-0 sm:col-span-1">
                  <ShowField name="date" label="Date" type="date" required />
                </div>
                <ShowField name="start_time" label="Start" type="time" defaultValue={template?.start_time?.slice(0, 5)} />
                <ShowField name="end_time" label="End" type="time" defaultValue={template?.end_time?.slice(0, 5)} />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <VenuePicker locations={locations} defaultValue={template ? {
                  venue_name: template.venue_name ?? '',
                  venue_address: template.venue_address ?? '',
                  club_location_id: template.club_location_id ?? '',
                  save_location: '',
                } : undefined} />
              </div>
              <Separator />
              <div className="space-y-1">
                <CardTitle>Tickets</CardTitle>
                <CardDescription>
                  {template ? 'Ticket types and prices are copied from the original show.' : 'The price applies to the Standard ticket. You can add more ticket types later.'}
                </CardDescription>
              </div>
              <div className={template ? 'grid grid-cols-1 gap-3 sm:grid-cols-2' : 'grid grid-cols-1 gap-3 sm:grid-cols-3'}>
                <ShowField name="capacity" label="Capacity" type="number" min={1} placeholder="e.g. 120" defaultValue={template?.capacity ?? ''} />
                {!template && <ShowField name="ticket_price" label="Ticket price" type="number" min={0} step={0.01} placeholder="199.00" />}
                <Field className="min-w-0 gap-1.5">
                  <FieldLabel htmlFor="currency">Currency</FieldLabel>
                  <Select name="currency" defaultValue={template ? normalizeCurrency(template.currency) : clubCurrency}>
                    <SelectTrigger id="currency" className={`${FIELD_TRIGGER_CLASS} data-[size=default]:h-10`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CURRENCIES.map(({ code, name }) => (
                        <SelectItem key={code} value={code}>{code} — {name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              </div>
            </CardContent>
            <CardFooter className="justify-end gap-2 border-t">
              <Button asChild variant="outline"><Link href="/admin-app/shows">Cancel</Link></Button>
              <PendingButton pendingLabel="Creating…" type="submit">Create show</PendingButton>
            </CardFooter>
          </Card>
        </ToastActionForm>

        {!!shows?.length && (
          <Card id="templates" className="scroll-mt-20">
            <CardHeader>
              <CardTitle>Duplicate a show</CardTitle>
              <CardDescription>Choose a show to copy its details and ticket types.</CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-2 md:grid-cols-2">
              {shows.map(show => (
                <Button key={show.id} asChild variant="outline" className="h-auto min-w-0 justify-start gap-3 rounded-xl p-3 text-left">
                  <Link href={`/admin-app/shows/new?from=${show.id}`}>
                    <span className="relative grid h-14 w-11 shrink-0 place-items-center overflow-hidden rounded-md bg-muted">
                      {show.poster_url ? <Image src={show.poster_url} alt="" fill sizes="44px" className="object-cover" /> : <Ticket />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{show.title}</span>
                      <span className="block truncate text-xs font-normal text-muted-foreground">
                        {show.date} · {show.start_time?.slice(0, 5) || 'Time TBA'}
                      </span>
                      <span className="block truncate text-xs font-normal text-muted-foreground">{showVenue(show).line ?? 'Venue TBA'}</span>
                    </span>
                    <Copy className="text-muted-foreground" />
                  </Link>
                </Button>
              ))}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  )
}
