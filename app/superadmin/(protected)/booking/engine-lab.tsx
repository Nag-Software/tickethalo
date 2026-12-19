'use client'

import * as React from 'react'
import {
  Activity,
  ArrowRight,
  CalendarDays,
  Filter,
  FlaskConical,
  Gauge,
  Loader2,
  Lock,
  Play,
  RotateCcw,
  Save,
  Sparkles,
  Trophy,
  Users,
  Waves,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { ARTIST_ROLE_OPTIONS } from '@/lib/artist-roles'
import { SKILL_LEVELS, toSkillLevel } from '@/lib/artist-score'
import {
  BOOKING_SETTING_FIELDS,
  DEFAULT_BOOKING_SETTINGS,
  type BookingSettingKey,
  type BookingSettings,
} from '@/lib/booking-settings'
import {
  FIXED_RULES,
  effectiveSettings,
  simulateSeason,
  simulateSpot,
  type PriorityToggles,
  type RuleKey,
  type SimSpot,
} from '@/lib/booking-simulation'
import { saveBookingSettingsAction } from './actions'
import { loadSimulationAction, type SimulationData } from './simulation-actions'

/**
 * Bookingmotoren, slik superadmin ser og styrer den.
 *
 * Tre ting på én flate: de faste reglene (hvem som kan få tilbud), poengene
 * (hvem som står først) og bølgene (hvor mange som spørres hvilken dag). Alle
 * parameterne kan endres her, og simuleringen regner på nytt med en gang —
 * med de ekte komikerne i databasen og de samme funksjonene som motoren.
 *
 * Ingenting her sender noe. Bare «Save to production» endrer motoren.
 */

export type LabClub = { id: string; name: string; city: string | null }
export type LabShow = { id: string; title: string; date: string; club_id: string }

const FIELD = Object.fromEntries(BOOKING_SETTING_FIELDS.map((field) => [field.key, field])) as Record<
  BookingSettingKey,
  (typeof BOOKING_SETTING_FIELDS)[number]
>

const GROUPS: Array<{ title: string; icon: React.ElementType; keys: BookingSettingKey[] }> = [
  { title: 'Timing', icon: CalendarDays, keys: ['offer_response_days', 'reminder_hours', 'late_offer_response_hours', 'lineup_deadline_days', 'rush_days'] },
]

const ENERGY_OPTIONS = [
  { value: 'any', label: 'Any energy' },
  { value: 'high', label: 'High energy' },
  { value: 'medium', label: 'Medium energy' },
  { value: 'low', label: 'Low energy' },
]

const GENDER_OPTIONS = [
  { value: 'any', label: 'Any gender' },
  { value: 'woman', label: 'Woman' },
  { value: 'man', label: 'Man' },
]

const RULE_RESULT_LABEL: Record<RuleKey, string> = {
  not_approved: 'Not approved',
  needs_approval: 'Needs approval',
  guest: 'Guest, did not apply',
  unavailable: 'Busy that date',
  clash: 'Clash',
  role: 'Wrong role',
  energy: 'Wrong energy',
  gender: 'Wrong gender',
  skill: 'Below min. skill',
}

const PANEL = 'rounded-2xl border bg-card shadow-sm'
const GRID_BG = '[background-image:radial-gradient(color-mix(in_oklab,currentColor_12%,transparent)_1px,transparent_1px)] [background-size:18px_18px]'

export function EngineLab({
  saved,
  clubs,
  shows,
}: {
  saved: BookingSettings
  clubs: LabClub[]
  shows: LabShow[]
}) {
  const [settings, setSettings] = React.useState<BookingSettings>(saved)
  const [baseline, setBaseline] = React.useState<BookingSettings>(saved)
  const [disabledRules, setDisabledRules] = React.useState<Set<RuleKey>>(new Set())
  // En faktor som er lagret som 0, står som slått av.
  const [priority, setPriority] = React.useState<PriorityToggles>(() => togglesFor(saved))
  const [saving, setSaving] = React.useState(false)
  const [issues, setIssues] = React.useState<Partial<Record<BookingSettingKey, string>>>({})

  const [clubId, setClubId] = React.useState(clubs[0]?.id ?? '')
  const [showId, setShowId] = React.useState('')
  const [date, setDate] = React.useState(() => new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10))
  const [data, setData] = React.useState<SimulationData | null>(null)
  const [loading, setLoading] = React.useState(false)
  const [loadError, setLoadError] = React.useState<string | null>(null)

  const [spotKey, setSpotKey] = React.useState<string>('custom')
  const [custom, setCustom] = React.useState<SimSpot>({
    role_name: ARTIST_ROLE_OPTIONS[2].label,
    energy_level: 'any',
    required_gender: 'any',
    min_skill: null,
    quantity: 1,
  })

  const [tab, setTab] = React.useState<'queue' | 'season'>('queue')
  const [seasonShows, setSeasonShows] = React.useState(8)
  const [seasonEvery, setSeasonEvery] = React.useState(7)

  const clubShows = shows.filter((show) => show.club_id === clubId)
  const toSave = effectiveSettings(settings, priority)
  const dirtyKeys = BOOKING_SETTING_FIELDS.filter((field) => toSave[field.key] !== baseline[field.key]).map((field) => field.key)
  const simulationOnly = disabledRules.size > 0 || !priority.applicantsFirst

  const spot: SimSpot | null = React.useMemo(() => {
    if (spotKey === 'custom') return custom
    return data?.spots.find((row) => row.id === spotKey) ?? null
  }, [spotKey, custom, data])

  const result = React.useMemo(() => {
    if (!data || !spot) return null
    return simulateSpot(data.pool, data.show, spot, { settings, disabledRules, priority })
  }, [data, spot, settings, disabledRules, priority])

  const season = React.useMemo(() => {
    if (!data || !spot || tab !== 'season') return null
    return simulateSeason(data.pool, data.show, spot, {
      settings,
      disabledRules,
      priority,
      shows: seasonShows,
      everyDays: seasonEvery,
    })
  }, [data, spot, settings, disabledRules, priority, tab, seasonShows, seasonEvery])

  async function load() {
    if (!clubId) return
    setLoading(true)
    setLoadError(null)
    const response = await loadSimulationAction({ clubId, showId: showId || null, date })
    setLoading(false)
    if ('error' in response) {
      setLoadError(response.error)
      return
    }
    setData(response.data)
    setSpotKey(response.data.spots[0]?.id ?? 'custom')
  }

  function setValue(key: BookingSettingKey, value: number) {
    const field = FIELD[key]
    const clamped = Math.min(field.max, Math.max(field.min, field.decimals ? Math.round(value * 10) / 10 : Math.round(value)))
    setSettings((current) => ({ ...current, [key]: clamped }))
    setIssues((current) => ({ ...current, [key]: undefined }))
  }

  /** Slår en faktor på igjen med standardvekten hvis den sto på 0. */
  function switchFactor(factor: 'skill' | 'rotation', on: boolean) {
    const key = factor === 'skill' ? 'quality_weight' : 'rotation_penalty'
    if (on && settings[key] === 0) setValue(key, DEFAULT_BOOKING_SETTINGS[key])
    setPriority((current) => ({ ...current, [factor]: on }))
  }

  function toggleRule(rule: RuleKey) {
    setDisabledRules((current) => {
      const next = new Set(current)
      if (next.has(rule)) next.delete(rule)
      else next.add(rule)
      return next
    })
  }

  async function save() {
    setSaving(true)
    const formData = new FormData()
    for (const field of BOOKING_SETTING_FIELDS) formData.set(field.key, String(toSave[field.key]))
    const state = await saveBookingSettingsAction({ status: 'idle', message: null, issues: {}, savedAt: null }, formData)
    setSaving(false)
    if (state.status === 'saved') {
      setBaseline(toSave)
      setSettings(toSave)
      setPriority((current) => ({ ...togglesFor(toSave), applicantsFirst: current.applicantsFirst }))
      setIssues({})
      toast.success('The engine runs on these settings from the next run.')
    } else {
      setIssues(state.issues)
      toast.error(state.message ?? 'Could not save the settings.')
    }
  }

  const day1 = result?.waves[0]?.offersOut ?? 0

  return (
    <div className="flex flex-col gap-6">
      {/* ── Rørledningen ─────────────────────────────────────────────── */}
      <section className={cn(PANEL, 'relative overflow-hidden p-5 sm:p-6')}>
        <div className={cn('pointer-events-none absolute inset-0 text-foreground', GRID_BG)} aria-hidden />
        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              <span className="relative flex size-2">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-[var(--ev-accent-fill)] opacity-60" />
                <span className="relative inline-flex size-2 rounded-full bg-[var(--ev-accent-fill)]" />
              </span>
              Engine lab
            </p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight">How the engine picks who gets an offer</h2>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              Every comedian passes the fixed rules, is ranked by points, and is asked in waves. Change any number and the
              simulation below runs again on the real comedians. Nothing is sent.
            </p>
          </div>
          {dirtyKeys.length > 0 && (
            <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">
              {dirtyKeys.length} unsaved {dirtyKeys.length === 1 ? 'change' : 'changes'}
            </span>
          )}
        </div>

        <div className="relative mt-5 grid gap-3 md:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr] md:items-stretch">
          <Stage icon={Users} label="Comedians" value={data ? data.pool.length : '—'} hint="Roster and applicants" />
          <Arrow />
          <Stage icon={Filter} label="Pass the rules" value={result ? result.eligible : '—'} hint={`${FIXED_RULES.length - disabledRules.size} of ${FIXED_RULES.length} rules on`} />
          <Arrow />
          <Stage icon={Trophy} label="Ranked by points" value={result ? (result.ranked[0] ? nameOf(result.ranked[0].comedian) : 'Nobody') : '—'} hint="First in the queue" />
          <Arrow />
          <Stage icon={Waves} label="Offers on day 1" value={result ? day1 : '—'} hint={`${settings.offers_per_day} per spot a day, cap ${settings.offers_per_slot}`} />
        </div>
      </section>

      <div className="grid gap-6 xl:grid-cols-[380px_1fr]">
        {/* ── Kontrollene ─────────────────────────────────────────────── */}
        <div className="flex flex-col gap-4">
          <section className={cn(PANEL, 'p-4')}>
            <PanelTitle icon={FlaskConical} title="Simulate on" />
            <div className="mt-3 flex flex-col gap-2.5">
              <Select label="Club" value={clubId} onChange={(value) => { setClubId(value); setShowId(''); setData(null) }}>
                {clubs.map((club) => (
                  <option key={club.id} value={club.id}>{club.name}{club.city ? ` · ${club.city}` : ''}</option>
                ))}
              </Select>
              <Select label="Evening" value={showId} onChange={setShowId}>
                <option value="">An imagined evening</option>
                {clubShows.map((show) => (
                  <option key={show.id} value={show.id}>{show.date} · {show.title}</option>
                ))}
              </Select>
              {!showId && (
                <label className="flex items-center justify-between gap-3 text-sm">
                  <span className="text-muted-foreground">Date</span>
                  <input
                    type="date"
                    value={date}
                    onChange={(event) => setDate(event.target.value)}
                    className="h-9 rounded-lg border bg-background px-2.5 text-sm"
                  />
                </label>
              )}
              <Button onClick={load} disabled={loading || !clubId} className="mt-1">
                {loading ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />}
                {data ? 'Reload comedians' : 'Load comedians'}
              </Button>
              {loadError && <p className="text-sm text-destructive">{loadError}</p>}
            </div>

            {data && (
              <div className="mt-4 border-t pt-4">
                <Select label="Spot" value={spotKey} onChange={setSpotKey}>
                  {data.spots.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.position}. {row.role_name}{row.min_skill ? ` · min. skill ${row.min_skill}` : ''}
                    </option>
                  ))}
                  <option value="custom">Custom spot</option>
                </Select>
                {spotKey === 'custom' && (
                  <div className="mt-2.5 grid grid-cols-2 gap-2">
                    <MiniSelect value={custom.role_name} onChange={(value) => setCustom({ ...custom, role_name: value })}>
                      {ARTIST_ROLE_OPTIONS.map((role) => <option key={role.value} value={role.label}>{role.label}</option>)}
                    </MiniSelect>
                    <MiniSelect value={String(custom.min_skill ?? '')} onChange={(value) => setCustom({ ...custom, min_skill: toSkillLevel(value) })}>
                      <option value="">Any skill level</option>
                      {SKILL_LEVELS.filter((level) => level > 1).map((level) => <option key={level} value={level}>Min. skill {level}</option>)}
                    </MiniSelect>
                    <MiniSelect value={custom.energy_level} onChange={(value) => setCustom({ ...custom, energy_level: value })}>
                      {ENERGY_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </MiniSelect>
                    <MiniSelect value={custom.required_gender} onChange={(value) => setCustom({ ...custom, required_gender: value })}>
                      {GENDER_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </MiniSelect>
                    <MiniSelect value={String(custom.quantity)} onChange={(value) => setCustom({ ...custom, quantity: Number(value) })}>
                      {[1, 2, 3, 4].map((count) => <option key={count} value={count}>{count} {count === 1 ? 'seat' : 'seats'}</option>)}
                    </MiniSelect>
                  </div>
                )}
              </div>
            )}
          </section>

          <section className={cn(PANEL, 'p-4')}>
            <PanelTitle icon={Lock} title="Fixed rules" note="Always on in production" />
            <p className="mt-1 text-xs text-muted-foreground">Switch one off to see what it does here. It stays on in the engine.</p>
            <ul className="mt-3 flex flex-col gap-1">
              {FIXED_RULES.map((rule, index) => {
                const row = result?.funnel.find((entry) => entry.rule === rule.key)
                const on = !disabledRules.has(rule.key)
                return (
                  <li key={rule.key} className={cn('flex items-center gap-3 rounded-xl px-2 py-1.5', !on && 'opacity-60')}>
                    <span className="w-4 text-right font-mono text-[11px] text-muted-foreground">{index + 1}</span>
                    <div className="min-w-0 flex-1" title={rule.help}>
                      <p className="truncate text-[13px] font-medium">{rule.label}</p>
                      {rule.key === 'clash' && on && (
                        <p className="text-[11px] text-muted-foreground">Within {settings.conflict_window_hours} hours</p>
                      )}
                    </div>
                    {row && row.removed > 0 && on && (
                      <span className="rounded-full bg-red-50 px-2 py-0.5 font-mono text-[11px] text-red-700 dark:bg-red-950/50 dark:text-red-300">
                        −{row.removed}
                      </span>
                    )}
                    <Switch checked={on} onChange={() => toggleRule(rule.key)} label={rule.label} />
                  </li>
                )
              })}
            </ul>
            <div className="mt-3 border-t pt-3">
              <Slider settingKey="conflict_window_hours" settings={settings} baseline={baseline} issue={issues.conflict_window_hours} onChange={setValue} />
            </div>
          </section>

          <section className={cn(PANEL, 'p-4')}>
            <PanelTitle icon={Gauge} title="Priority" note="Who is asked first" />
            <div className="mt-3 rounded-xl bg-muted/60 px-3 py-2.5 font-mono text-[12px] leading-relaxed">
              <span className="text-emerald-700 dark:text-emerald-400">score × {priority.skill ? settings.quality_weight : 0} / 10</span>
              {' − '}
              <span className="text-red-700 dark:text-red-400">{priority.rotation ? settings.rotation_penalty : 0} × shows at the club ±{settings.rotation_window_days}d</span>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Score is the club’s, from post-show reviews (5.0 unrated). A level the club sets by hand counts as the middle of
              that level: 3 → 5.0, 4 → 6.75, 5 → 8.25, 6 → 9.5. Ties go to whoever waited longest since their last evening at the club.
            </p>
            <div className="mt-3 flex flex-col gap-3">
              <ToggleRow label="Skill level" checked={priority.skill} onChange={(value) => switchFactor('skill', value)} />
              {priority.skill && <Slider settingKey="quality_weight" settings={settings} baseline={baseline} issue={issues.quality_weight} onChange={setValue} />}
              <ToggleRow label="Rotation" checked={priority.rotation} onChange={(value) => switchFactor('rotation', value)} />
              {priority.rotation && (
                <>
                  <Slider settingKey="rotation_penalty" settings={settings} baseline={baseline} issue={issues.rotation_penalty} onChange={setValue} />
                  <Slider settingKey="rotation_window_days" settings={settings} baseline={baseline} issue={issues.rotation_window_days} onChange={setValue} />
                </>
              )}
              <ToggleRow
                label="Applicants first"
                note="Fixed rule"
                checked={priority.applicantsFirst}
                onChange={(value) => setPriority({ ...priority, applicantsFirst: value })}
              />
            </div>
            {(!priority.skill || !priority.rotation) && (
              <p className="mt-3 text-xs text-muted-foreground">
                A factor switched off saves as 0 points.
              </p>
            )}
          </section>

          <section className={cn(PANEL, 'p-4')}>
            <PanelTitle icon={Waves} title="Waves" note="How many are asked" />
            <div className="mt-3 flex flex-col gap-3">
              <Slider settingKey="offers_per_day" settings={settings} baseline={baseline} issue={issues.offers_per_day} onChange={setValue} />
              <Slider settingKey="offers_per_slot" settings={settings} baseline={baseline} issue={issues.offers_per_slot} onChange={setValue} />
            </div>
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              If a comedian declines on the day the offer was sent, the next eligible comedian can
              get a replacement offer immediately. For example, with 1 new offer per day, a decline
              this morning allows another offer today. The open offer limit always applies, even
              close to the lineup deadline.
            </p>
          </section>

          {GROUPS.map((group) => (
            <section key={group.title} className={cn(PANEL, 'p-4')}>
              <PanelTitle icon={group.icon} title={group.title} />
              <div className="mt-3 flex flex-col gap-3">
                {group.keys.map((key) => (
                  <Slider key={key} settingKey={key} settings={settings} baseline={baseline} issue={issues[key]} onChange={setValue} />
                ))}
              </div>
            </section>
          ))}

          <section className={cn(PANEL, 'sticky bottom-4 flex flex-col gap-2 p-4')}>
            <Button
              onClick={save}
              disabled={saving || dirtyKeys.length === 0}
            >
              {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
              Save to production
            </Button>
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" className="flex-1" onClick={() => { setSettings(baseline); setPriority(togglesFor(baseline)); setDisabledRules(new Set()) }}>
                <RotateCcw className="size-3.5" /> Back to saved
              </Button>
              <Button variant="ghost" size="sm" className="flex-1" onClick={() => { setSettings(DEFAULT_BOOKING_SETTINGS); setPriority((current) => ({ ...togglesFor(DEFAULT_BOOKING_SETTINGS), applicantsFirst: current.applicantsFirst })) }}>
                <Sparkles className="size-3.5" /> Defaults
              </Button>
            </div>
            {simulationOnly && (
              <p className="text-xs text-muted-foreground">Switched-off rules and “applicants first” only apply in the simulation.</p>
            )}
          </section>
        </div>

        {/* ── Resultatet ──────────────────────────────────────────────── */}
        <section className={cn(PANEL, 'min-w-0 p-4 sm:p-5')}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <PanelTitle icon={Activity} title="Simulation" note={data ? `${data.show.date}${data.show.id ? '' : ' · imagined'}` : undefined} />
            <div className="flex rounded-full bg-muted p-[3px]" role="tablist" aria-label="Simulation view">
              {(['queue', 'season'] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  onClick={() => setTab(key)}
                  className={cn(
                    'h-7 rounded-full px-3.5 text-[13px] font-medium transition-colors',
                    tab === key ? 'bg-background shadow-sm' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {key === 'queue' ? 'Queue' : 'Season'}
                </button>
              ))}
            </div>
          </div>

          {!data ? (
            <div className={cn('mt-4 flex min-h-80 flex-col items-center justify-center gap-2 rounded-xl border border-dashed text-center text-muted-foreground', GRID_BG)}>
              <FlaskConical className="size-6" />
              <p className="text-sm font-medium text-foreground">Load a club’s comedians to start</p>
              <p className="max-w-sm text-xs">Pick a real show to use its spots and applicants, or an imagined evening with a spot you set up yourself.</p>
            </div>
          ) : !spot ? (
            <p className="mt-4 text-sm text-muted-foreground">Choose a spot.</p>
          ) : tab === 'queue' && result ? (
            <QueueView result={result} settings={settings} />
          ) : season ? (
            <SeasonView
              season={season}
              seats={spot.quantity}
              shows={seasonShows}
              every={seasonEvery}
              onShows={setSeasonShows}
              onEvery={setSeasonEvery}
            />
          ) : null}
        </section>
      </div>
    </div>
  )
}

// ─── Køen ────────────────────────────────────────────────────────────────

function QueueView({ result, settings }: { result: NonNullable<ReturnType<typeof simulateSpot>>; settings: BookingSettings }) {
  const [showExcluded, setShowExcluded] = React.useState(false)
  const max = Math.max(1, ...result.ranked.map((row) => row.skillPoints))
  const dayOf = new Map<string, number>()
  for (const wave of result.waves) for (const id of wave.newIds) dayOf.set(id, wave.day)

  return (
    <div className="mt-4">
      {result.ranked.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
          Nobody passes the rules for this spot.
        </p>
      ) : (
        <ol aria-label="Queue" className="flex flex-col gap-1">
          {result.ranked.map((row) => {
            const day = dayOf.get(row.comedian.id)
            return (
              <li
                key={row.comedian.id}
                className={cn(
                  'grid grid-cols-[2rem_1fr_auto] items-center gap-3 rounded-xl px-2 py-2 transition-colors hover:bg-muted/50 sm:grid-cols-[2rem_minmax(0,14rem)_1fr_auto]',
                  day === 1 && 'bg-[var(--ev-accent-fill)]/[0.06]',
                )}
              >
                <span className="text-right font-mono text-xs text-muted-foreground">{row.position}</span>
                <div className="flex min-w-0 items-center gap-2.5">
                  <Initials name={nameOf(row.comedian)} />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{nameOf(row.comedian)}</p>
                    <p className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                      <span className="rounded bg-muted px-1.5 font-mono">Skill {row.level}{row.comedian.skill_override ? ' · set' : ''}</span>
                      {row.applied && <span className="rounded bg-sky-100 px-1.5 text-sky-800 dark:bg-sky-950 dark:text-sky-300">Applied</span>}
                      {row.comedian.booking_type === 'guest' && <span className="rounded bg-sky-100 px-1.5 text-sky-800 dark:bg-sky-950 dark:text-sky-300">Guest</span>}
                      {!row.comedian.onRoster && <span className="rounded bg-muted px-1.5">New</span>}
                    </p>
                  </div>
                </div>
                <div className="hidden min-w-0 sm:block" title={`Score ${row.rankingScore.toFixed(1)} · ${row.clubBookingsInWindow} shows in ±${settings.rotation_window_days} days`}>
                  <div className="relative h-2.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className="absolute inset-y-0 left-0 rounded-full bg-emerald-500/80 transition-[width] duration-500"
                      style={{ width: `${(row.skillPoints / max) * 100}%` }}
                    />
                    {row.rotationPoints > 0 && (
                      <div
                        className="absolute inset-y-0 rounded-full bg-red-500/80 transition-all duration-500"
                        style={{
                          left: `${(Math.max(0, row.skillPoints - row.rotationPoints) / max) * 100}%`,
                          width: `${(Math.min(row.rotationPoints, row.skillPoints) / max) * 100}%`,
                        }}
                      />
                    )}
                  </div>
                  <p className="mt-1 font-mono text-[10.5px] text-muted-foreground">
                    +{round(row.skillPoints)} skill{row.rotationPoints > 0 ? ` −${round(row.rotationPoints)} rotation` : ''}
                    {row.lastClubBookingDate ? ` · last ${row.lastClubBookingDate}` : ' · never played here'}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-mono text-sm font-semibold tabular-nums">{round(row.points)}</p>
                  {day ? (
                    <p className="text-[10.5px] font-medium text-[var(--ev-accent-fill)]">Day {day}</p>
                  ) : (
                    <p className="text-[10.5px] text-muted-foreground">Waits</p>
                  )}
                </div>
              </li>
            )
          })}
        </ol>
      )}

      {result.waves.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {result.waves.map((wave) => (
            <span key={wave.day} className="rounded-full border px-2.5 py-1 font-mono text-[11px]">
              Day {wave.day}: {wave.offersOut} out
            </span>
          ))}
          <span className="px-1 py-1 text-[11px] text-muted-foreground">if nobody answers</span>
        </div>
      )}

      {result.excluded.length > 0 && (
        <div className="mt-5 border-t pt-3">
          <button type="button" onClick={() => setShowExcluded(!showExcluded)} className="text-[13px] font-medium text-muted-foreground hover:text-foreground">
            {showExcluded ? 'Hide' : 'Show'} the {result.excluded.length} who don’t pass the rules
          </button>
          {showExcluded && (
            <ul className="mt-2 grid gap-1 sm:grid-cols-2">
              {result.excluded.map(({ comedian, rule }) => (
                <li key={comedian.id} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-[13px]">
                  <span className="truncate">{nameOf(comedian)}</span>
                  <span className="shrink-0 rounded bg-muted px-1.5 text-[11px] text-muted-foreground">{RULE_RESULT_LABEL[rule]}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

// ─── Sesongen ────────────────────────────────────────────────────────────

function SeasonView({
  season,
  seats,
  shows,
  every,
  onShows,
  onEvery,
}: {
  season: ReturnType<typeof simulateSeason>
  seats: number
  shows: number
  every: number
  onShows: (value: number) => void
  onEvery: (value: number) => void
}) {
  const max = Math.max(1, ...season.counts.map((row) => row.bookings))
  const booked = season.counts.filter((row) => row.bookings > 0).length
  const levelMax = Math.max(1, ...season.byLevel.map((row) => row.evenings))

  return (
    <div className="mt-4">
      <p className="text-xs text-muted-foreground">
        The same spot, show after show. The top {seats === 1 ? 'comedian says' : `${seats} say`} yes each time, and each booking counts
        in the rotation for the next shows. Busy dates and clashes are left out.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground">Shows</span>
          <input type="number" min={2} max={52} value={shows} onChange={(event) => onShows(clampInt(event.target.value, 2, 52))} className="h-8 w-16 rounded-lg border bg-background px-2 text-right font-mono" />
        </label>
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground">Every</span>
          <input type="number" min={1} max={60} value={every} onChange={(event) => onEvery(clampInt(event.target.value, 1, 60))} className="h-8 w-16 rounded-lg border bg-background px-2 text-right font-mono" />
          <span className="text-muted-foreground">days</span>
        </label>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Metric label="Comedians booked" value={`${booked} / ${season.counts.length}`} hint={`Of those who qualify, over ${season.shows.length} shows`} />
        <Metric label="Most evenings" value={String(season.counts[0]?.bookings ?? 0)} hint={season.counts[0] ? nameOf(season.counts[0].comedian) : '—'} />
      </div>

      <div className="mt-4 overflow-hidden rounded-xl border">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-b bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
              <th className="px-3 py-2 text-left font-medium">Skill level</th>
              <th className="px-3 py-2 text-left font-medium">Evenings</th>
              <th className="px-3 py-2 text-right font-medium">Got one</th>
              <th className="px-3 py-2 text-right font-medium">Most for one</th>
            </tr>
          </thead>
          <tbody>
            {season.byLevel.map((row) => (
              <tr key={row.level} className="border-b last:border-0">
                <td className="px-3 py-2 font-mono font-semibold">{row.level}</td>
                <td className="px-3 py-2">
                  <div className="flex items-center gap-2">
                    <div className="h-2 w-28 overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-[var(--ev-accent-fill)] transition-[width] duration-500" style={{ width: `${(row.evenings / levelMax) * 100}%` }} />
                    </div>
                    <span className="font-mono tabular-nums">{row.evenings}</span>
                  </div>
                </td>
                <td className="px-3 py-2 text-right font-mono tabular-nums">{row.booked} of {row.comedians}</td>
                <td className="px-3 py-2 text-right font-mono tabular-nums">{row.most}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Fair means the higher levels get more evenings, and within a level the evenings go round: “Most for one” stays low.
      </p>

      <ul className="mt-5 flex flex-col gap-1.5">
        {season.counts.map(({ comedian, bookings }) => (
          <li key={comedian.id} className="grid grid-cols-[minmax(0,12rem)_1fr_2rem] items-center gap-3 text-[13px]">
            <span className="truncate">{nameOf(comedian)}</span>
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-[var(--ev-accent-fill)] transition-[width] duration-500" style={{ width: `${(bookings / max) * 100}%` }} />
            </div>
            <span className="text-right font-mono tabular-nums">{bookings}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

// ─── Byggeklosser ────────────────────────────────────────────────────────

function Stage({ icon: Icon, label, value, hint }: { icon: React.ElementType; label: string; value: React.ReactNode; hint: string }) {
  return (
    <div className="rounded-xl border bg-background/80 px-4 py-3 backdrop-blur">
      <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
        <Icon className="size-3.5" aria-hidden />
        {label}
      </p>
      <p className="mt-1 truncate font-mono text-2xl font-semibold tabular-nums">{value}</p>
      <p className="truncate text-[11px] text-muted-foreground">{hint}</p>
    </div>
  )
}

function Arrow() {
  return (
    <div className="hidden items-center justify-center text-muted-foreground md:flex" aria-hidden>
      <ArrowRight className="size-4" />
    </div>
  )
}

function PanelTitle({ icon: Icon, title, note }: { icon: React.ElementType; title: string; note?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Icon className="size-4 text-[var(--ev-accent-fill)]" aria-hidden />
        {title}
      </h3>
      {note && <span className="text-[11px] text-muted-foreground">{note}</span>}
    </div>
  )
}

function Slider({
  settingKey,
  settings,
  baseline,
  issue,
  onChange,
}: {
  settingKey: BookingSettingKey
  settings: BookingSettings
  baseline: BookingSettings
  issue?: string
  onChange: (key: BookingSettingKey, value: number) => void
}) {
  const field = FIELD[settingKey]
  const value = settings[settingKey]
  const changed = value !== baseline[settingKey]
  // Glidebryteren går til et fornuftig tak; feltet tar hele spennet.
  const sliderMax = settingKey === 'quality_weight' ? 300 : settingKey === 'rotation_window_days' ? 120 : field.max
  return (
    <div title={field.help}>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={`lab-${settingKey}`} className="text-[13px] font-medium">
          {field.label}
          {changed && <span className="ml-1.5 text-[11px] font-normal text-amber-600 dark:text-amber-400">was {baseline[settingKey]}</span>}
        </label>
        <span className="flex items-center gap-1">
          <input
            type="number"
            value={value}
            min={field.min}
            max={field.max}
            step={field.step}
            onChange={(event) => onChange(settingKey, Number(event.target.value))}
            aria-label={`${field.label} (${field.unit})`}
            className="h-7 w-16 rounded-md border bg-background px-1.5 text-right font-mono text-[13px] tabular-nums"
          />
          <span className="w-14 truncate text-[11px] text-muted-foreground" title={field.unit}>{field.unit}</span>
        </span>
      </div>
      <input
        id={`lab-${settingKey}`}
        type="range"
        min={field.min}
        max={sliderMax}
        step={field.step}
        value={Math.min(value, sliderMax)}
        onChange={(event) => onChange(settingKey, Number(event.target.value))}
        className="mt-1.5 w-full accent-[var(--ev-accent-fill)]"
      />
      {issue && <p className="text-xs text-destructive">{issue}</p>}
    </div>
  )
}

function ToggleRow({ label, note, checked, onChange }: { label: string; note?: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[13px] font-medium">
        {label}
        {note && <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">{note}</span>}
      </span>
      <Switch checked={checked} onChange={() => onChange(!checked)} label={label} />
    </div>
  )
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
        checked ? 'bg-[var(--ev-accent-fill)]' : 'bg-muted-foreground/30',
      )}
    >
      <span className={cn('inline-block size-4 rounded-full bg-background shadow transition-transform', checked ? 'translate-x-[18px]' : 'translate-x-0.5')} />
    </button>
  )
}

function Select({ label, value, onChange, children }: { label: string; value: string; onChange: (value: string) => void; children: React.ReactNode }) {
  return (
    <label className="flex items-center justify-between gap-3 text-sm">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)} className="h-9 min-w-0 flex-1 rounded-lg border bg-background px-2 text-sm">
        {children}
      </select>
    </label>
  )
}

function MiniSelect({ value, onChange, children }: { value: string; onChange: (value: string) => void; children: React.ReactNode }) {
  return (
    <select value={value} onChange={(event) => onChange(event.target.value)} className="h-8 min-w-0 rounded-lg border bg-background px-2 text-[13px]">
      {children}
    </select>
  )
}

function Metric({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-xl border px-3.5 py-3">
      <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className="mt-0.5 font-mono text-xl font-semibold tabular-nums">{value}</p>
      <p className="truncate text-[11px] text-muted-foreground">{hint}</p>
    </div>
  )
}

function Initials({ name }: { name: string }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('')
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold text-muted-foreground">
      {initials || '?'}
    </span>
  )
}

function togglesFor(settings: BookingSettings): PriorityToggles {
  return { skill: settings.quality_weight > 0, rotation: settings.rotation_penalty > 0, applicantsFirst: true }
}

function nameOf(comedian: { stage_name: string | null; full_name: string }) {
  return comedian.stage_name?.trim() || comedian.full_name
}

function round(value: number) {
  return Math.round(value * 10) / 10
}

function clampInt(value: string, min: number, max: number) {
  const number = Math.round(Number(value))
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : min
}
