'use client'

import { useState } from 'react'

const field = 'rounded-lg border border-input bg-background px-3 py-2 text-sm'

export function ShowRepeat() {
  const [repeat, setRepeat] = useState('once')
  const [dates, setDates] = useState([1])
  return (
    <div className="my-4 space-y-3">
      <div className="flex flex-wrap items-end gap-4">
        <label className="grid gap-1.5 text-xs font-medium">
          Repeat
          <select name="repeat" className={field} value={repeat} onChange={e => setRepeat(e.target.value)}>
            <option value="once">Does not repeat</option>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
            <option value="custom">Choose dates</option>
          </select>
        </label>
        {(repeat === 'weekly' || repeat === 'monthly') && (
          <label className="grid gap-1.5 text-xs font-medium">
            Shows including the first
            <input type="number" className={field} min={2} max={52} name="count" required defaultValue={6} />
          </label>
        )}
      </div>
      {repeat === 'custom' && (
        <div className="flex flex-wrap gap-3">
          {dates.map((id, i) => (
            <div key={id} className="flex items-center gap-2">
              <input type="date" className={field} required name="extra_date" aria-label={`Additional date ${i + 1}`} />
              {dates.length > 1 && <button type="button" aria-label="Remove date" onClick={() => setDates(dates.filter(d => d !== id))}>×</button>}
            </div>
          ))}
          <button type="button" disabled={dates.length >= 51} className="text-sm underline" onClick={() => setDates([...dates, Math.max(...dates) + 1])}>Add date</button>
        </div>
      )}
      {repeat !== 'once' && <p className="text-xs text-muted-foreground">Each date creates a draft. We’ll email you a month before each show to review the line-up. Booking starts only when you approve it.</p>}
    </div>
  )
}
