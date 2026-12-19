'use client'

import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FIELD_FRAME_CLASS, FIELD_TRIGGER_CLASS } from './form-fields'

export function ShowRepeat() {
  const [repeat, setRepeat] = useState('once')
  const [dates, setDates] = useState([1])

  return (
    <>
      <Field className="min-w-0 gap-1.5">
        <FieldLabel htmlFor="show-repeat">Repeat</FieldLabel>
        <Select name="repeat" value={repeat} onValueChange={setRepeat}>
          <SelectTrigger id="show-repeat" className={`${FIELD_TRIGGER_CLASS} data-[size=default]:h-10`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="once">Does not repeat</SelectItem>
            <SelectItem value="weekly">Weekly</SelectItem>
            <SelectItem value="monthly">Monthly</SelectItem>
            <SelectItem value="custom">Choose dates</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      {repeat !== 'once' && (
        <div className="col-span-full space-y-3 rounded-xl bg-muted/50 p-4">
          {repeat === 'custom' ? (
            <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {dates.map((id, i) => (
                <Field key={id} className="min-w-0 gap-1.5">
                  <FieldLabel htmlFor={`extra-date-${id}`}>Additional date {i + 1}</FieldLabel>
                  <div className="flex items-center gap-1">
                    <Input id={`extra-date-${id}`} type="date" className={FIELD_FRAME_CLASS} required name="extra_date" />
                    {dates.length > 1 && (
                      <Button type="button" variant="ghost" size="icon" aria-label={`Remove date ${i + 1}`}
                        onClick={() => setDates(dates.filter(d => d !== id))}>
                        <X />
                      </Button>
                    )}
                  </div>
                </Field>
              ))}
              <Button type="button" variant="outline" className="h-10 justify-self-start"
                disabled={dates.length >= 51} onClick={() => setDates([...dates, Math.max(...dates) + 1])}>
                <Plus /> Add date
              </Button>
            </div>
          ) : (
            <Field className="max-w-xs gap-1.5">
              <FieldLabel htmlFor="show-count">Number of shows, including the first</FieldLabel>
              <Input id="show-count" type="number" className={FIELD_FRAME_CLASS} min={2} max={52} name="count" required defaultValue={6} />
            </Field>
          )}
          <FieldDescription>Each date creates a draft. We’ll email you a month before each show to review the line-up. Booking starts only when you approve it.</FieldDescription>
        </div>
      )}
    </>
  )
}
