'use client'

import * as React from 'react'
import { ChevronDown, ChevronUp, Copy, Plus, Trash2 } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import {
  Card,
  CardContent,
  CardHeader,
} from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  addRequirementAction,
  cancelOfferAction,
  reorderRequirementsAction,
  updateRequirementAction,
  deleteRequirementAction,
} from '../actions'
import { SKILL_LEVELS, skillRequirementLabel } from '@/lib/artist-score'
import { ARTIST_ROLE_LABEL_OPTIONS, canonicalRoleLabel } from '@/lib/artist-roles'
import { spotTypeMenuOptions } from '@/lib/spot-types'
import { MAX_SPOT_DURATION, MIN_SPOT_DURATION } from '@/lib/spot-duration'
import { RoleIcon } from '@/components/admin/show-booking-card'
import { StartBookingCard } from './lineup-queue-dialog'
import { ChooseComedianButton, LockSpotButton, SpotIconButton, SpotNumber, spotCardClass } from './lineup-ui'
import type { LineupArtist } from '@/components/admin/artist-picker'
import type { RequirementCompensationType, RequirementEnergy, RequirementGender, SkillLevel } from '@/types/database'

// ─── Types ────────────────────────────────────────────────────────────────────

type Requirement = {
  id: string
  lineup_position: number
  role_name: string
  energy_level: RequirementEnergy
  required_gender: RequirementGender
  min_skill: SkillLevel | null
  duration_minutes: number | null
  compensation_type: RequirementCompensationType | null
  compensation_amount: number | null
  compensation_percent: number | null
  quantity?: number
  confirmedNames?: string[]
  pendingRequests?: { id: string; name: string }[]
  /** Låst av bookeren. Se migrasjon 108. */
  locked: boolean
}

type ReqState = {
  lineup_position: number
  role_name: string
  energy_level: RequirementEnergy
  required_gender: RequirementGender
  /** Minste skill level som tekst, «1»–«6». «1» = alle, lagres som null. */
  min_skill: string
  /** Minutter som tekst, slik feltet har dem. Tomt = ikke satt. */
  duration_minutes: string
  compensation_type: RequirementCompensationType | ''
  compensation_amount: string
  compensation_percent: string
}

type WizardStep = 0 | 1 | 2 | 3 | 4 | 5

type WizardState = ReqState & { step: WizardStep }

type DragEdge = 'top' | 'bottom'

type CompensationIssue = {
  tone: 'destructive' | 'warning'
  message: string
}

type Props = {
  showId: string
  showStatus: string
  reviewLineup?: boolean
  showCurrency: string
  requirements: Requirement[]
  /**
   * Taket for prosentavtalene samlet — klubbens andel av billettinntekten
   * (`clubs.artist_share_bps`, 90 % som standard). Samme grense som
   * `ensurePercentAllocationWithinLimit` håndhever på serveren.
   */
  percentLimit: number
  /**
   * Hvor mange på klubbens liste som passer hver plass, slik den er lagret —
   * og hvor mange det hadde vært uten kravet til skill level. Se
   * `requirementMatchCounts` i page.tsx.
   */
  matchCounts: Record<string, { total: number; withoutSkill: number }>
  /** Klubbens aktive spot-typer, i klubbens rekkefølge. Se lib/spot-types.ts. */
  spotTypeNames?: string[]
  /** Komikerne bookeren kan velge selv («Choose comedian»). */
  chooseArtists?: LineupArtist[]
}

// ─── Constants ────────────────────────────────────────────────────────────────

const WIZARD_INITIAL: WizardState = {
  step: 0,
  lineup_position: 0,
  role_name: '',
  energy_level: 'any',
  required_gender: 'any',
  min_skill: '1',
  duration_minutes: '',
  compensation_type: '',
  compensation_amount: '',
  compensation_percent: '',
}

/**
 * Rammen rundt hver kriteriekontroll — samme høyde og radius i alle fire rutene.
 *
 * 30px, ikke 36: etiketten står inne i kontrollen i stedet for over den, så
 * hver rute bærer to linjer informasjon på under halve høyden. Seks plasser
 * skal få plass på skjermen uten å scrolle.
 */

// Fire valg (Tom, ClickUp «Line Up fane»). «Unknown» er tatt bort: en plass
// ber ikke om ukjent energi. Står en gammel plass på det, vises det likevel.
const ENERGY_OPTIONS: { value: RequirementEnergy; label: string; icon: string }[] = [
  { value: 'any', label: 'Any', icon: '∞' },
  { value: 'high', label: 'High', icon: '⚡' },
  { value: 'medium', label: 'Medium', icon: '〰' },
  { value: 'low', label: 'Low', icon: '🌊' },
]

// `prefer_not_to_say` står ikke her — se `RequirementGender`. Et show kan
// ikke etterspørre et ikke-svar.
const GENDER_OPTIONS: { value: RequirementGender; label: string; icon: string }[] = [
  { value: 'any', label: 'Any', icon: '⚡' },
  { value: 'woman', label: 'Woman', icon: '♀' },
  { value: 'man', label: 'Man', icon: '♂' },
  { value: 'non_binary', label: 'Non-binary', icon: '⚧' },
]

// «1 or higher» er det samme som ingen grense, og heter det her.
const SKILL_OPTIONS = SKILL_LEVELS.map((value) => ({
  value: String(value),
  label: value === 1 ? 'Any skill level' : skillRequirementLabel(value),
}))

const ENERGY_LABELS: Record<RequirementEnergy, string> = {
  any: 'All energy levels',
  high: 'High energy',
  medium: 'Medium energy',
  low: 'Low energy',
  uncertain: 'Unknown energy',
}

const GENDER_LABELS: Record<RequirementGender, string> = {
  any: 'All genders',
  woman: 'Women',
  man: 'Men',
  non_binary: 'Non-binary',
}

const COMPENSATION_TYPE_OPTIONS: Array<{
  value: RequirementCompensationType | ''
  label: string
  hint: string
  accent: string
}> = [
  { value: 'fixed', label: 'Fixed amount', hint: 'Set a specific fee per comedian.', accent: 'bg-emerald-500/10 text-emerald-700 ring-emerald-500/20' },
  { value: 'percent', label: 'Percentage', hint: 'Share a cut of the total between the comedians.', accent: 'bg-sky-500/10 text-sky-700 ring-sky-500/20' },
  { value: '', label: 'Unpaid', hint: 'The comedian plays this spot without a fee.', accent: 'bg-muted text-muted-foreground ring-border' },
]

const REQUIREMENT_DRAFTS_STORAGE_PREFIX = 'show-requirement-drafts:'

// ─── Helper ───────────────────────────────────────────────────────────────────

function toPlainNumber(value: string) {
  const normalized = value.trim().replace(',', '.')
  if (!normalized) return null
  const parsed = Number(normalized)
  return Number.isFinite(parsed) ? parsed : null
}

function formatEditableNumber(value: number | null) {
  if (value == null) return ''
  return Number.isInteger(value) ? String(value) : String(value).replace(/(\.\d*?)0+$/, '$1').replace(/\.0$/, '')
}

function formatCurrency(minorAmount: number | null, currency: string) {
  if (minorAmount == null) return 'Not set'
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  }).format(minorAmount / 100)
}

function formatPercent(value: number) {
  return new Intl.NumberFormat('en-GB', {
    minimumFractionDigits: value % 1 === 0 ? 0 : 1,
    maximumFractionDigits: 2,
  }).format(value)
}

function stateFromRequirement(requirement: Requirement): ReqState {
  return {
    lineup_position: requirement.lineup_position,
    role_name: canonicalRoleLabel(requirement.role_name) ?? ARTIST_ROLE_LABEL_OPTIONS[0],
    energy_level: requirement.energy_level,
    required_gender: requirement.required_gender,
    min_skill: String(requirement.min_skill ?? 1),
    duration_minutes: requirement.duration_minutes != null ? String(requirement.duration_minutes) : '',
    compensation_type: requirement.compensation_type ?? '',
    compensation_amount: requirement.compensation_amount != null ? formatEditableNumber(requirement.compensation_amount / 100) : '',
    compensation_percent: requirement.compensation_percent != null ? formatEditableNumber(requirement.compensation_percent) : '',
  }
}

function buildFormData(showId: string, reqId: string, state: ReqState): FormData {
  const fd = new FormData()
  fd.set('show_id', showId)
  fd.set('req_id', reqId)
  fd.set('lineup_position', String(state.lineup_position))
  fd.set('role_name', state.role_name)
  fd.set('quantity', '1')
  fd.set('energy_level', state.energy_level)
  fd.set('required_gender', state.required_gender)
  fd.set('min_skill', state.min_skill)
  fd.set('duration_minutes', state.duration_minutes)
  fd.set('compensation_type', state.compensation_type)
  fd.set('compensation_amount', state.compensation_amount)
  fd.set('compensation_percent', state.compensation_percent)
  return fd
}

function isSameReqState(left: ReqState, right: ReqState) {
  return left.lineup_position === right.lineup_position
    && left.role_name === right.role_name
    && left.energy_level === right.energy_level
    && left.required_gender === right.required_gender
    && left.min_skill === right.min_skill
    && left.duration_minutes === right.duration_minutes
    && left.compensation_type === right.compensation_type
    && left.compensation_amount === right.compensation_amount
    && left.compensation_percent === right.compensation_percent
}

function loadRequirementDrafts(showId: string) {
  if (typeof window === 'undefined') {
    return {} as Record<string, ReqState>
  }

  try {
    const raw = window.localStorage.getItem(`${REQUIREMENT_DRAFTS_STORAGE_PREFIX}${showId}`)
    if (!raw) {
      return {} as Record<string, ReqState>
    }

    const parsed = JSON.parse(raw) as Record<string, ReqState>
    return parsed ?? {}
  } catch {
    return {} as Record<string, ReqState>
  }
}

function saveRequirementDrafts(showId: string, drafts: Record<string, ReqState>) {
  if (typeof window === 'undefined') {
    return
  }

  const key = `${REQUIREMENT_DRAFTS_STORAGE_PREFIX}${showId}`
  if (Object.keys(drafts).length === 0) {
    window.localStorage.removeItem(key)
    return
  }

  window.localStorage.setItem(key, JSON.stringify(drafts))
}

function totalPercentAllocation(
  ids: string[],
  states: Record<string, ReqState>,
  override?: { id: string; state: ReqState }
) {
  return ids.reduce((sum, id) => {
    const state = override?.id === id ? override.state : states[id]
    if (!state || state.compensation_type !== 'percent') {
      return sum
    }
    return sum + (toPlainNumber(state.compensation_percent) ?? 0)
  }, 0)
}

function blockingCompensationIssue(
  ids: string[],
  states: Record<string, ReqState>,
  id: string,
  nextState: ReqState,
  percentLimit: number
) {
  if (nextState.compensation_type === 'fixed') {
    const amount = toPlainNumber(nextState.compensation_amount)
    if (amount != null && amount < 0) {
      return 'The amount must be 0 or higher.'
    }
    return null
  }

  if (nextState.compensation_type === 'percent') {
    const percent = toPlainNumber(nextState.compensation_percent)
    if (percent != null && (percent < 0 || percent > 100)) {
      return 'Percentage must be between 0 and 100.'
    }

    const projectedTotal = totalPercentAllocation(ids, states, { id, state: nextState })
    if (projectedTotal > percentLimit + 0.0001) {
      return `Total percentage cannot exceed ${percentLimit}% of ticket sales.`
    }
  }

  return null
}

function compensationIssue(
  ids: string[],
  states: Record<string, ReqState>,
  id: string,
  state: ReqState,
  percentLimit: number
): CompensationIssue | null {
  const blockingIssue = blockingCompensationIssue(ids, states, id, state, percentLimit)
  if (blockingIssue) {
    return { tone: 'destructive', message: blockingIssue }
  }

  if (state.compensation_type === 'fixed' && toPlainNumber(state.compensation_amount) == null) {
    return { tone: 'warning', message: 'Fixed amount missing' }
  }

  if (state.compensation_type === 'percent' && toPlainNumber(state.compensation_percent) == null) {
    return { tone: 'warning', message: 'Percentage missing' }
  }

  return null
}

function compensationSummary(state: ReqState, currency: string) {
  if (state.compensation_type === 'fixed') {
    const amount = toPlainNumber(state.compensation_amount)
    return amount == null ? 'Fixed amount missing' : formatCurrency(Math.round(amount * 100), currency)
  }

  if (state.compensation_type === 'percent') {
    const percent = toPlainNumber(state.compensation_percent)
    return percent == null ? 'Percentage missing' : `${formatPercent(percent)}%`
  }

  return 'Unpaid'
}

function moveRequirementId(ids: string[], draggedId: string, targetId: string, edge: DragEdge) {
  if (draggedId === targetId) {
    return ids
  }

  const next = ids.filter((id) => id !== draggedId)
  const targetIndex = next.indexOf(targetId)

  if (targetIndex === -1) {
    return ids
  }

  next.splice(edge === 'top' ? targetIndex : targetIndex + 1, 0, draggedId)
  return next
}

// ─── RequirementsTab ──────────────────────────────────────────────────────────

export function RequirementsTab({
  showId,
  showStatus,
  reviewLineup,
  showCurrency,
  requirements,
  percentLimit,
  matchCounts,
  spotTypeNames = ARTIST_ROLE_LABEL_OPTIONS,
  chooseArtists = [],
}: Props) {
  const router = useRouter()

  const [wizard, setWizard] = React.useState<WizardState>(WIZARD_INITIAL)
  const [isAdding, startAdding] = React.useTransition()
  const [isReordering, startReordering] = React.useTransition()
  const [isDeleting, startDeleting] = React.useTransition()

  const sortedRequirements = [...requirements].sort(
    (left, right) => left.lineup_position - right.lineup_position || left.role_name.localeCompare(right.role_name)
  )

  const [reqStates, setReqStates] = React.useState<Record<string, ReqState>>(
    () => Object.fromEntries(sortedRequirements.map((requirement) => [requirement.id, stateFromRequirement(requirement)]))
  )
  const [orderedIds, setOrderedIds] = React.useState<string[]>(() => sortedRequirements.map((requirement) => requirement.id))
  const [dirtyIds, setDirtyIds] = React.useState<Set<string>>(new Set())
  const [savingIds, setSavingIds] = React.useState<Set<string>>(new Set())
  const [draggingId, setDraggingId] = React.useState<string | null>(null)
  const [dropTarget, setDropTarget] = React.useState<{ id: string; edge: DragEdge } | null>(null)
  const debounceTimers = React.useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  const savedStates = React.useRef<Record<string, ReqState>>(
    Object.fromEntries(sortedRequirements.map((requirement) => [requirement.id, stateFromRequirement(requirement)]))
  )
  const reqStatesRef = React.useRef(reqStates)

  const persistReq = React.useCallback(
    (id: string, state: ReqState) => {
      setSavingIds((prev) => new Set([...prev, id]))
      updateRequirementAction(buildFormData(showId, id, state))
        .then((result) => {
          setSavingIds((prev) => {
            const next = new Set(prev)
            next.delete(id)
            return next
          })
          // Avvist av serveren: feltet forblir «ulagret», så bookeren ser at
          // verdien ikke ble tatt imot, og får vite hvorfor.
          if (!result.ok) {
            toast.error(result.error)
            return
          }
          // Antallet som passer plassen regnes på serveren. Er et kriterium
          // endret, hentes siden på nytt, så tallet under plassen følger med.
          const saved = savedStates.current[id]
          if (!saved || saved.role_name !== state.role_name || saved.energy_level !== state.energy_level
            || saved.required_gender !== state.required_gender || saved.min_skill !== state.min_skill) {
            savedStates.current[id] = state
            router.refresh()
          }
          setDirtyIds((prev) => {
            const latestState = reqStatesRef.current[id]
            if (!latestState || !isSameReqState(latestState, state) || !prev.has(id)) {
              return prev
            }

            const next = new Set(prev)
            next.delete(id)
            return next
          })
        })
        .catch((err: unknown) => {
          setSavingIds((prev) => {
            const next = new Set(prev)
            next.delete(id)
            return next
          })
          toast.error((err as Error)?.message ?? 'Saving failed')
        })
    },
    [router, showId]
  )

  React.useEffect(() => {
    reqStatesRef.current = reqStates
  }, [reqStates])

  React.useEffect(() => {
    const timers = debounceTimers.current
    return () => {
      Object.values(timers).forEach((timer) => clearTimeout(timer))
    }
  }, [])

  React.useEffect(() => {
    const cachedDrafts = loadRequirementDrafts(showId)
    // Et utkast lagret før et felt fantes (som `min_skill`), mangler
    // feltet. Det fylles fra plassen, så kontrollen ikke står uten verdi.
    const validDrafts = Object.fromEntries(
      Object.entries(cachedDrafts).flatMap(([id, draft]) => {
        const requirement = sortedRequirements.find((row) => row.id === id)
        return requirement ? [[id, { ...stateFromRequirement(requirement), ...draft }]] : []
      })
    )

    if (Object.keys(validDrafts).length === 0) {
      saveRequirementDrafts(showId, {})
      return
    }

    const mergedStates = {
      ...Object.fromEntries(sortedRequirements.map((requirement) => [requirement.id, stateFromRequirement(requirement)])),
      ...validDrafts,
    }

    const restoreTimer = setTimeout(() => {
      setReqStates(mergedStates)
      setDirtyIds(new Set(Object.keys(validDrafts)))

      for (const [id, state] of Object.entries(validDrafts)) {
        const blockingIssue = blockingCompensationIssue(orderedIds, mergedStates, id, state, percentLimit)
        if (!blockingIssue) {
          debounceTimers.current[id] = setTimeout(() => {
            delete debounceTimers.current[id]
            persistReq(id, state)
          }, 150)
        }
      }
    }, 0)

    return () => clearTimeout(restoreTimer)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showId])

  React.useEffect(() => {
    const drafts = Object.fromEntries(
      [...dirtyIds]
        .map((id) => [id, reqStates[id]] as const)
        .filter((entry): entry is [string, ReqState] => Boolean(entry[1]))
    )
    saveRequirementDrafts(showId, drafts)
  }, [dirtyIds, reqStates, showId])

  // ── Autosave logic ──────────────────────────────────────────────────────────

  const scheduleAutosave = React.useCallback(
    (id: string, state: ReqState) => {
      clearTimeout(debounceTimers.current[id])
      debounceTimers.current[id] = setTimeout(() => {
        delete debounceTimers.current[id]
        persistReq(id, state)
      }, 600)
    },
    [persistReq]
  )

  const flushAutosave = React.useCallback(
    (id: string) => {
      const current = reqStatesRef.current[id]
      if (!current) return

      const blockingIssue = blockingCompensationIssue(orderedIds, reqStatesRef.current, id, current, percentLimit)
      if (blockingIssue) return

      clearTimeout(debounceTimers.current[id])
      delete debounceTimers.current[id]
      persistReq(id, current)
    },
    [orderedIds, persistReq, percentLimit]
  )

  function updateField(id: string, field: keyof ReqState, value: string) {
    const current = reqStates[id]
    if (!current) return

    const next = { ...current, [field]: value } as ReqState
    setReqStates((prev) => ({ ...prev, [id]: next }))
    setDirtyIds((prev) => new Set([...prev, id]))

    const blockingIssue = blockingCompensationIssue(orderedIds, reqStates, id, next, percentLimit)
    if (blockingIssue) {
      clearTimeout(debounceTimers.current[id])
      delete debounceTimers.current[id]
      return
    }

    if (field === 'role_name' || field === 'compensation_amount' || field === 'compensation_percent') {
      scheduleAutosave(id, next)
    } else {
      clearTimeout(debounceTimers.current[id])
      persistReq(id, next)
    }
  }

  function updateLineupPositions(nextOrderedIds: string[]) {
    setReqStates((prev) => {
      const next = { ...prev }
      nextOrderedIds.forEach((id, index) => {
        const current = next[id]
        if (current) {
          next[id] = { ...current, lineup_position: index + 1 }
        }
      })
      return next
    })
  }

  function saveOrder(nextOrderedIds: string[], previousOrderedIds: string[]) {
    updateLineupPositions(nextOrderedIds)
    setOrderedIds(nextOrderedIds)

    startReordering(async () => {
      try {
        const fd = new FormData()
        fd.set('show_id', showId)
        fd.set('ordered_ids', JSON.stringify(nextOrderedIds))
        await reorderRequirementsAction(fd)
        router.refresh()
      } catch (err: unknown) {
        updateLineupPositions(previousOrderedIds)
        setOrderedIds(previousOrderedIds)
        toast.error((err as Error)?.message ?? 'Could not save the new order')
      }
    })
  }

  function handleDragStart(id: string, event: React.DragEvent<HTMLDivElement>) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', id)
    setDraggingId(id)
  }

  function handleDragOver(id: string, event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault()
    const bounds = event.currentTarget.getBoundingClientRect()
    const edge: DragEdge = event.clientY < bounds.top + bounds.height / 2 ? 'top' : 'bottom'
    setDropTarget({ id, edge })
  }

  function handleDrop(targetId: string, event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault()

    const draggedId = draggingId ?? event.dataTransfer.getData('text/plain')
    if (!draggedId) {
      return
    }

    const bounds = event.currentTarget.getBoundingClientRect()
    const edge: DragEdge = event.clientY < bounds.top + bounds.height / 2 ? 'top' : 'bottom'
    const previousOrderedIds = orderedIds
    const nextOrderedIds = moveRequirementId(previousOrderedIds, draggedId, targetId, edge)

    setDraggingId(null)
    setDropTarget(null)

    if (nextOrderedIds.join('|') === previousOrderedIds.join('|')) {
      return
    }

    saveOrder(nextOrderedIds, previousOrderedIds)
  }

  /** Opp eller ned ett hakk. Dra og slipp virker ikke med fingeren på mobil. */
  function moveByOne(id: string, delta: -1 | 1) {
    const from = orderedIds.indexOf(id)
    const to = from + delta
    if (from < 0 || to < 0 || to >= orderedIds.length) return
    const next = [...orderedIds]
    ;[next[from], next[to]] = [next[to], next[from]]
    saveOrder(next, orderedIds)
  }

  // ── Spot actions ────────────────────────────────────────────────────────────

  /** Samme plass én gang til — rolle, kriterier og honorar følger med. */
  function duplicateRequirement(state: ReqState) {
    const fd = new FormData()
    fd.set('show_id', showId)
    fd.set('role_name', state.role_name)
    fd.set('quantity', '1')
    fd.set('energy_level', state.energy_level)
    fd.set('required_gender', state.required_gender)
    fd.set('min_skill', state.min_skill)
    fd.set('duration_minutes', state.duration_minutes)
    fd.set('compensation_type', state.compensation_type)
    fd.set('compensation_amount', state.compensation_amount)
    fd.set('compensation_percent', state.compensation_percent)

    startAdding(async () => {
      try {
        const result = await addRequirementAction(fd)
        if (!result.ok) {
          toast.error(result.error)
          return
        }
        toast.success('Lineup spot duplicated')
        router.refresh()
      } catch (err: unknown) {
        toast.error((err as Error)?.message ?? 'Duplication failed')
      }
    })
  }

  /** Sletting ligger på én knapp nå, så plassen bekreftes før den forsvinner. */
  function handleDeleteRequirement(reqId: string, roleName: string) {
    if (!window.confirm(`Delete the ${roleName} spot?`)) return

    const fd = new FormData()
    fd.set('show_id', showId)
    fd.set('req_id', reqId)

    startDeleting(async () => {
      try {
        await deleteRequirementAction(fd)
        toast.success('Lineup spot deleted')
        router.refresh()
      } catch (err: unknown) {
        toast.error((err as Error)?.message ?? 'Deleting failed')
      }
    })
  }

  // ── Wizard submit ───────────────────────────────────────────────────────────

  function submitDefault() {
    const fd = new FormData()

    fd.set('show_id', showId)
    // Første aktive type uten egen rolle i lineupen står først; ellers Middle / Feature.
    fd.set('role_name', spotTypeNames.includes('Middle / Feature') ? 'Middle / Feature' : spotTypeNames[0] ?? 'Middle / Feature')
    fd.set('quantity', '1')
    fd.set('energy_level', "any")
    fd.set('required_gender', "any")
    fd.set('compensation_type', "")
    fd.set('compensation_amount', "")
    fd.set('compensation_percent', "")

    startAdding(async () => {
      try {
        const result = await addRequirementAction(fd)
        if (!result.ok) {
          toast.error(result.error)
          return
        }
        setWizard(WIZARD_INITIAL)
        toast.success('Requirement added')
        router.refresh()
      } catch (err: unknown) {
        toast.error((err as Error)?.message ?? 'Saving failed')
      }
    })
  }

  function submitWizard() {
    const fd = new FormData()
    fd.set('show_id', showId)
    fd.set('role_name', wizard.role_name)
    fd.set('quantity', '1')
    fd.set('energy_level', wizard.energy_level)
    fd.set('required_gender', wizard.required_gender)
    fd.set('min_skill', wizard.min_skill)
    fd.set('duration_minutes', wizard.duration_minutes)
    fd.set('compensation_type', wizard.compensation_type)
    fd.set('compensation_amount', wizard.compensation_amount)
    fd.set('compensation_percent', wizard.compensation_percent)
    startAdding(async () => {
      try {
        const result = await addRequirementAction(fd)
        if (!result.ok) {
          toast.error(result.error)
          return
        }
        setWizard(WIZARD_INITIAL)
        toast.success('Requirement added')
        router.refresh()
      } catch (err: unknown) {
        toast.error((err as Error)?.message ?? 'Saving failed')
      }
    })
  }

  const canEdit = ['draft', 'booking', 'fullbooked'].includes(showStatus)
  const requirementMap = Object.fromEntries(sortedRequirements.map((requirement) => [requirement.id, requirement]))
  const orderedRequirements = orderedIds
    .map((id) => requirementMap[id])
    .filter((requirement): requirement is Requirement => Boolean(requirement))
  const totalPercent = totalPercentAllocation(orderedIds, reqStates)
  // ── Booking blockers ────────────────────────────────────────────────────
  const missingRoleName = orderedRequirements.filter((req) => !(reqStates[req.id]?.role_name ?? req.role_name).trim()).length
  const missingAmount = orderedRequirements.filter((req) => {
    const state = reqStates[req.id]
    if (!state) return false
    if (state.compensation_type === 'fixed' && !state.compensation_amount.trim()) return true
    if (state.compensation_type === 'percent' && !state.compensation_percent.trim()) return true
    return false
  }).length
  const blockingIssueCount = orderedRequirements.filter((req) => {
    const state = reqStates[req.id]
    return state ? compensationIssue(orderedIds, reqStates, req.id, state, percentLimit)?.tone === 'destructive' : false
  }).length

  const bookingBlockers: string[] = []
  if (orderedRequirements.length === 0) bookingBlockers.push('Add at least one lineup spot')
  if (missingRoleName > 0) bookingBlockers.push(`${missingRoleName} spot${missingRoleName > 1 ? 's are' : ' is'} missing a role name`)
  if (missingAmount > 0) bookingBlockers.push(`${missingAmount} spot${missingAmount > 1 ? 's are' : ' is'} missing an amount or percentage`)
  if (blockingIssueCount > 0) bookingBlockers.push(`${blockingIssueCount} spot${blockingIssueCount > 1 ? 's have' : ' has'} invalid values`)
  if (totalPercent > percentLimit + 0.0001) bookingBlockers.push(`Percentage allocation is ${Math.round(totalPercent * 10) / 10}% (max ${percentLimit}%)`)
  const canStartBooking = bookingBlockers.length === 0

  return (
    <div className="max-w-4xl space-y-2.5">
      {/* ── Existing requirements ─────────────────────────────────────────── */}
      {orderedRequirements.length > 0 && (
        <div className="space-y-2.5">
          {orderedRequirements.map((req, index) => {
            const state = reqStates[req.id] ?? stateFromRequirement(req)
            const saving = savingIds.has(req.id)
            const reserved = (req.confirmedNames?.length ?? 0) + (req.pendingRequests?.length ?? 0)
            const issue = compensationIssue(orderedIds, reqStates, req.id, state, percentLimit)
            const activeDropTarget = dropTarget?.id === req.id ? dropTarget.edge : null
            const isPercent = state.compensation_type === 'percent'

            return (
              <div
                key={req.id}
                draggable={canEdit}
                onDragStart={(event) => handleDragStart(req.id, event)}
                onDragOver={(event) => handleDragOver(req.id, event)}
                onDrop={(event) => handleDrop(req.id, event)}
                onDragEnd={() => {
                  setDraggingId(null)
                  setDropTarget(null)
                }}
                className={cn(
                  spotCardClass,
                  'relative transition-all',
                  draggingId === req.id && 'scale-[0.995] opacity-70',
                  isReordering && 'duration-150'
                )}
              >
                {activeDropTarget && (
                  <div
                    className={cn(
                      'pointer-events-none absolute inset-x-4 z-10 h-0.5 rounded-full bg-[var(--ev-accent-fill)]',
                      activeDropTarget === 'top' ? '-top-2' : '-bottom-2'
                    )}
                  />
                )}

                {/* ── Header row ── */}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-3 pb-2.5 sm:px-5">
                  <SpotNumber
                    position={index + 1}
                    title={canEdit ? 'Drag to reorder' : undefined}
                    className={cn('size-7 text-xs', canEdit && 'cursor-grab active:cursor-grabbing')}
                  />

                  <RoleIcon roleName={state.role_name} className="size-[18px] shrink-0 text-[var(--ev-accent-fill)]" />

                  <div className="relative min-w-0">
                    <select
                      value={state.role_name}
                      onChange={(e) => updateField(req.id, 'role_name', e.target.value)}
                      onBlur={() => flushAutosave(req.id)}
                      aria-label="Role"
                      className="w-full min-w-0 appearance-none rounded-lg bg-transparent py-0.5 pl-1 pr-6 text-[15px] font-bold outline-none transition-colors hover:bg-muted/60 focus-visible:bg-muted/60"
                    >
                      {spotTypeMenuOptions(spotTypeNames, state.role_name).map((role) => (
                        <option key={role} value={role}>{role}</option>
                      ))}
                    </select>
                    <ChevronDown className="pointer-events-none absolute right-1 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  </div>

                  {issue && <StatusPill tone={issue.tone}>{issue.message}</StatusPill>}
                  {saving && (
                    <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary animate-pulse">
                      Saving…
                    </span>
                  )}
                  {isReordering && (
                    <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                      …
                    </span>
                  )}

                  <div className="ml-auto flex shrink-0 items-center gap-1.5">
                    {canEdit && (
                      <span className="flex items-center gap-1 sm:hidden">
                        <SpotIconButton
                          onClick={() => moveByOne(req.id, -1)}
                          disabled={isReordering || index === 0}
                          aria-label={`Move the ${state.role_name} spot up`}
                          title="Move up"
                        >
                          <ChevronUp className="size-4" />
                        </SpotIconButton>
                        <SpotIconButton
                          onClick={() => moveByOne(req.id, 1)}
                          disabled={isReordering || index === orderedRequirements.length - 1}
                          aria-label={`Move the ${state.role_name} spot down`}
                          title="Move down"
                        >
                          <ChevronDown className="size-4" />
                        </SpotIconButton>
                      </span>
                    )}
                    {canEdit && (
                      <ChooseComedianButton
                        showId={showId}
                        requirementId={req.id}
                        roleName={state.role_name}
                        artists={chooseArtists}
                        disabled={saving || dirtyIds.has(req.id) || reserved >= (req.quantity ?? 1)}
                      />
                    )}
                    {canEdit && (
                      <LockSpotButton
                        showId={showId}
                        requirementId={req.id}
                        roleName={state.role_name}
                        locked={req.locked}
                      />
                    )}
                    <SpotIconButton
                      onClick={() => duplicateRequirement(state)}
                      disabled={isAdding}
                      aria-label={`Duplicate the ${state.role_name} spot`}
                      title="Duplicate spot"
                    >
                      <Copy className="size-4" />
                    </SpotIconButton>
                    <SpotIconButton
                      tone="danger"
                      onClick={() => handleDeleteRequirement(req.id, state.role_name)}
                      disabled={isDeleting || reserved > 0}
                      aria-label={`Delete the ${state.role_name} spot`}
                      title="Delete spot"
                    >
                      <Trash2 className="size-4" />
                    </SpotIconButton>
                  </div>
                </div>

                {!!req.confirmedNames?.length && (
                  <p className="px-4 pb-3 text-sm sm:px-5">{req.confirmedNames.join(', ')} · Confirmed</p>
                )}
                {req.pendingRequests?.map(request => (
                  <div key={request.id} className="flex items-center gap-3 px-4 pb-3 text-sm sm:px-5">
                    <span>{request.name} · Awaiting reply</span>
                    <form action={cancelOfferAction} onSubmit={event => {
                      if (!window.confirm(`Withdraw the request to ${request.name}?`)) event.preventDefault()
                    }}>
                      <input type="hidden" name="show_id" value={showId} />
                      <input type="hidden" name="offer_id" value={request.id} />
                      <button type="submit" className="text-xs underline">Withdraw</button>
                    </form>
                  </div>
                ))}

                {/* ── Criteria ──
                    Én rad, som før — kortet skal ikke bli høyere. Etiketten
                    står inni feltet i stedet for foran det, så hvert felt er
                    én ramme med jevne mellomrom, og honoraret er ett felt med
                    modell og beløp. Raden brytes etter kortets egen bredde
                    (container query), ikke skjermens: hovedkolonnen er smal
                    også på brede skjermer. */}
                <div className="@container px-4 sm:px-5">
                  <div className="grid grid-cols-2 gap-2 @2xl:grid-cols-3 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,1.25fr)_minmax(0,0.85fr)_minmax(0,1.35fr)]">
                    <InlineField label="Energy">
                      <Select value={state.energy_level} onValueChange={(value) => updateField(req.id, 'energy_level', value)}>
                        <SelectTrigger aria-label="Energy" className={INLINE_TRIGGER_CLASS}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectLabel>Select energy level</SelectLabel>
                            {ENERGY_OPTIONS.map((opt) => (
                              <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </InlineField>

                    <InlineField label="Gender">
                      <Select value={state.required_gender} onValueChange={(value) => updateField(req.id, 'required_gender', value)}>
                        <SelectTrigger aria-label="Gender" className={INLINE_TRIGGER_CLASS}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectLabel>Select gender</SelectLabel>
                            {GENDER_OPTIONS.map((opt) => (
                              <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </InlineField>

                    <InlineField label="Min. skill">
                      <Select value={state.min_skill} onValueChange={(value) => updateField(req.id, 'min_skill', value)}>
                        <SelectTrigger aria-label="Min. skill" className={INLINE_TRIGGER_CLASS}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectLabel>Minimum skill level</SelectLabel>
                            {SKILL_OPTIONS.map((opt) => (
                              <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </InlineField>

                    <InlineField label="Duration">
                      <input
                        type="number"
                        inputMode="numeric"
                        min={MIN_SPOT_DURATION}
                        max={MAX_SPOT_DURATION}
                        step={1}
                        value={state.duration_minutes}
                        onChange={(event) => updateField(req.id, 'duration_minutes', event.target.value)}
                        onBlur={() => flushAutosave(req.id)}
                        placeholder="—"
                        aria-label={`Duration of the ${state.role_name} spot in minutes`}
                        className={INLINE_INPUT_CLASS}
                      />
                      <span className="shrink-0 pr-2 text-xs text-muted-foreground">min</span>
                    </InlineField>

                    <InlineField label="Fee" className="col-span-2 @2xl:col-span-2 @3xl:col-span-1">
                      <Select
                        value={state.compensation_type || '__unset'}
                        onValueChange={(value) => updateField(req.id, 'compensation_type', value === '__unset' ? '' : value)}
                      >
                        <SelectTrigger aria-label="Fee model" className={cn(INLINE_TRIGGER_CLASS, state.compensation_type !== '' && 'w-auto flex-none')}>
                          <SelectValue placeholder="Unpaid" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectLabel>Select fee model</SelectLabel>
                            <SelectItem value="__unset">Unpaid</SelectItem>
                            <SelectItem value="fixed">Fixed</SelectItem>
                            <SelectItem value="percent">% of sales</SelectItem>
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                      {state.compensation_type !== '' && (
                        <>
                          <span className="h-4 w-px shrink-0 bg-border" aria-hidden />
                          <input
                            type="number"
                            min={0}
                            step={isPercent ? '0.5' : '100'}
                            value={isPercent ? state.compensation_percent : state.compensation_amount}
                            onChange={(event) => updateField(
                              req.id,
                              isPercent ? 'compensation_percent' : 'compensation_amount',
                              event.target.value
                            )}
                            onBlur={() => flushAutosave(req.id)}
                            placeholder={isPercent ? '25' : '3500'}
                            aria-label={isPercent ? 'Percentage' : 'Amount'}
                            className={cn(INLINE_INPUT_CLASS, 'pl-2')}
                          />
                          <span className="shrink-0 pr-2 text-xs text-muted-foreground">{isPercent ? '%' : showCurrency}</span>
                        </>
                      )}
                    </InlineField>
                  </div>
                </div>

                <MatchCount counts={matchCounts[req.id]} dirty={dirtyIds.has(req.id)} />
              </div>
            )
          })}
        </div>
      )}

      {/* ── Add requirement wizard ─────────────────────────────────────────── */}
      {canEdit && (
        wizard.step === 0 ? (
          <button
            type="button"
            onClick={() => submitDefault()}
            disabled={isAdding}
            className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-border bg-transparent py-5 text-sm font-medium text-muted-foreground transition-all hover:border-foreground/30 hover:bg-muted/20 hover:text-foreground disabled:opacity-50"
          >
            <Plus className="size-4 opacity-60" />
            Add new lineup spot
          </button>
        ) : (
          <AddWizard
            wizard={wizard}
            setWizard={setWizard}
            onSubmit={submitWizard}
            isSubmitting={isAdding}
            showCurrency={showCurrency}
            existingPercentTotal={totalPercent}
            spotTypeNames={spotTypeNames}
          />
        )
      )}

      {/* ── Start booking, med forslaget før noe sendes ─────────────────── */}
      {requirements.length > 0 && ['draft', 'booking'].includes(showStatus) && (
        <StartBookingCard
          reviewLineup={reviewLineup}
          showId={showId}
          canStartBooking={canStartBooking}
          bookingBlockers={bookingBlockers}
        />
      )}
    </div>
  )
}

/**
 * Hvor mange på listen som passer plassen.
 *
 * Et for strengt nivå er usynlig ellers: plassen ser fin ut, og motoren
 * sender bare ingenting. Tallet er klubbens liste mot kravene til plassen —
 * ikke hvem som er ledig den kvelden, som forslaget under tar hensyn til.
 */
function MatchCount({ counts, dirty }: { counts?: { total: number; withoutSkill: number }; dirty: boolean }) {
  if (!counts || dirty) return <div className="h-3" />

  const { total, withoutSkill } = counts
  const comedians = (n: number) => `${n} ${n === 1 ? 'comedian' : 'comedians'}`
  const narrowedBySkill = withoutSkill > total

  return (
    <p
      className={cn(
        'px-4 pb-3 pt-2 text-xs sm:px-5',
        total === 0 ? 'font-medium text-amber-700 dark:text-amber-400' : 'text-muted-foreground'
      )}
    >
      {total === 0
        ? narrowedBySkill
          ? `No comedians on your list match — ${comedians(withoutSkill)} would with a lower skill level.`
          : 'No comedians on your list match this spot.'
        : narrowedBySkill
          ? `${comedians(total)} on your list match · ${withoutSkill} without the skill level`
          : `${comedians(total)} on your list match this spot`}
    </p>
  )
}

function StatusPill({ tone, children }: { tone: CompensationIssue['tone']; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        'rounded-md px-1.5 py-0.5 text-[10px] font-medium ring-1',
        tone === 'destructive'
          ? 'bg-destructive/10 text-destructive ring-destructive/20'
          : 'bg-amber-500/10 text-amber-700 ring-amber-500/20'
      )}
    >
      {children}
    </span>
  )
}

/** Feltene inni en `InlineField`: uten egen ramme, rammen er feltets. */
const INLINE_TRIGGER_CLASS = 'h-full min-w-0 flex-1 gap-1 border-0 bg-transparent px-1 text-[13px] shadow-none focus-visible:ring-0 dark:bg-transparent dark:hover:bg-transparent'
const INLINE_INPUT_CLASS = 'h-full w-full min-w-0 flex-1 bg-transparent px-1 text-[13px] tabular-nums outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none'

/**
 * Én kriterierute i kortet: etiketten inni rammen, foran verdien.
 *
 * Etiketten foran rammen ga seks etiketter og seks rammer om hverandre på
 * én rad — tett og uoversiktlig. Inni rammen er hvert felt én enhet, og
 * raden blir ikke høyere enn før.
 */
function InlineField({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        'flex h-[34px] min-w-0 items-center gap-1 rounded-lg border border-input bg-background pl-3 transition-colors',
        'focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/30',
        className,
      )}
    >
      <span className="shrink-0 text-xs text-muted-foreground">{label}</span>
      {children}
    </div>
  )
}

// ─── AddWizard ────────────────────────────────────────────────────────────────

function AddWizard({
  wizard,
  setWizard,
  onSubmit,
  isSubmitting,
  showCurrency,
  existingPercentTotal,
  spotTypeNames,
}: {
  spotTypeNames: string[]
  wizard: WizardState
  setWizard: React.Dispatch<React.SetStateAction<WizardState>>
  onSubmit: () => void
  isSubmitting: boolean
  showCurrency: string
  existingPercentTotal: number
}) {
  const roleInputRef = React.useRef<HTMLInputElement>(null)
  const TOTAL_STEPS = 5

  React.useEffect(() => {
    if (wizard.step === 1) {
      setTimeout(() => roleInputRef.current?.focus(), 50)
    }
  }, [wizard.step])

  function next() {
    setWizard((prev) => ({ ...prev, step: (Math.min(prev.step + 1, TOTAL_STEPS) as WizardStep) }))
  }
  function back() {
    setWizard((prev) => ({
      ...prev,
      step: prev.step === 5 && prev.compensation_type === '' ? 3 : (Math.max(prev.step - 1, 1) as WizardStep),
    }))
  }

  function chooseCompensationType(value: RequirementCompensationType | '') {
    setWizard((prev) => ({
      ...prev,
      compensation_type: value,
      compensation_amount: value === 'fixed' ? prev.compensation_amount : '',
      compensation_percent: value === 'percent' ? prev.compensation_percent : '',
      step: value === '' ? 5 : 4,
    }))
  }

  const progress = ((wizard.step - 1) / TOTAL_STEPS) * 100
  const wizardPercent = wizard.compensation_type === 'percent' ? toPlainNumber(wizard.compensation_percent) ?? 0 : 0
  const projectedPercentTotal = existingPercentTotal + wizardPercent
  const percentOverflow = projectedPercentTotal > 100.0001
  const compensationValueMissing = wizard.compensation_type === 'fixed'
    ? toPlainNumber(wizard.compensation_amount) == null
    : wizard.compensation_type === 'percent'
      ? toPlainNumber(wizard.compensation_percent) == null
      : false

  // Breadcrumb trail of already-answered steps
  const trail = [
    wizard.step > 1 && wizard.role_name,
    wizard.step > 2 && ENERGY_LABELS[wizard.energy_level],
    wizard.step > 3 && (wizard.compensation_type === 'fixed'
      ? 'fixed amount'
      : wizard.compensation_type === 'percent'
        ? 'percentage'
        : 'fee later'),
  ].filter(Boolean) as string[]

  return (
    <Card className="gap-0 ring-primary/20 pt-5 pb-0">
      {/* Slim progress bar */}
      <div className="h-1 bg-muted rounded-full mx-6 mb-2 overflow-hidden ">
        <div
          className="h-full bg-green-400 rounded-full transition-all duration-400"
          style={{ width: `${progress}%` }}
        />
      </div>

      <CardHeader className="border-b pb-2.5!">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1 mt-1.5">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              New spot — step {wizard.step}/{TOTAL_STEPS}
            </p>
            {trail.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {trail.map((t, i) => (
                  <span
                    key={i}
                    className="inline-flex items-center px-2 py-0.5 rounded-md bg-muted text-xs text-muted-foreground font-medium"
                  >
                    {t}
                  </span>
                ))}
              </div>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => setWizard(WIZARD_INITIAL)}
            className="text-muted-foreground shrink-0"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
          </Button>
        </div>
      </CardHeader>

      <CardContent className="py-5">

        {/* ── Step 1: Role ────────────────────────────────────────────────── */}
        {wizard.step === 1 && (
          <div className="space-y-5">
            <div>
              <h3 className="text-base font-semibold mb-1">Which role?</h3>
              <p className="text-sm text-muted-foreground">Pick one of the four fixed roles in the system.</p>
            </div>
            <Select
              value={wizard.role_name || '__unset'}
              onValueChange={(value) => setWizard((prev) => ({ ...prev, role_name: value === '__unset' ? '' : value }))}
            >
              <SelectTrigger className="text-base h-11 w-full">
                <SelectValue placeholder="Select role" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__unset">Select role</SelectItem>
                {spotTypeNames.map((role) => (
                  <SelectItem key={role} value={role}>{role}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex justify-end pt-1">
              <Button onClick={next} disabled={!wizard.role_name.trim()} size="sm">
                Next →
              </Button>
            </div>
          </div>
        )}

        {/* ── Step 2: Energy ──────────────────────────────────────────────── */}
        {wizard.step === 2 && (
          <div className="space-y-5">
            <div>
              <h3 className="text-base font-semibold mb-1">Energy level?</h3>
              <p className="text-sm text-muted-foreground">The artist&apos;s stage presence</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {ENERGY_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    setWizard((prev) => ({ ...prev, energy_level: opt.value }))
                    next()
                  }}
                  className={`h-16 rounded-xl border text-sm font-semibold transition-all flex flex-col items-center justify-center gap-1 ${
                    wizard.energy_level === opt.value
                      ? 'bg-primary text-primary-foreground border-primary ring-2 ring-primary/20'
                      : 'bg-muted/30 text-muted-foreground border-border hover:border-foreground/30 hover:bg-muted/50 hover:text-foreground'
                  }`}
                >
                  <span className="text-lg">{opt.icon}</span>
                  <span>{opt.label}</span>
                </button>
              ))}
            </div>
            <div className="flex justify-between pt-1">
              <Button variant="ghost" size="sm" onClick={back}>
                ← Back
              </Button>
            </div>
          </div>
        )}

        {/* ── Step 3: Compensation type ───────────────────────────────────── */}
        {wizard.step === 3 && (
          <div className="space-y-5">
            <div>
              <h3 className="text-base font-semibold mb-1">How is the comedian paid?</h3>
              <p className="text-sm text-muted-foreground">Pick a fixed fee, a percentage of the total, or leave it open.</p>
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              {COMPENSATION_TYPE_OPTIONS.map((option) => (
                <button
                  key={option.label}
                  type="button"
                  onClick={() => chooseCompensationType(option.value)}
                  className={cn(
                    'rounded-2xl border p-4 text-left transition-all',
                    wizard.compensation_type === option.value
                      ? 'border-primary bg-primary/5 ring-2 ring-primary/20'
                      : 'border-border bg-muted/20 hover:border-foreground/30 hover:bg-muted/40'
                  )}
                >
                  <div className={cn('inline-flex rounded-full px-2.5 py-1 text-[11px] font-medium ring-1', option.accent)}>
                    {option.label}
                  </div>
                  <p className="mt-3 text-sm font-semibold text-foreground">{option.label}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{option.hint}</p>
                </button>
              ))}
            </div>
            <div className="flex justify-between pt-1">
              <Button variant="ghost" size="sm" onClick={back}>
                ← Back
              </Button>
            </div>
          </div>
        )}

        {/* ── Step 4: Compensation value ─────────────────────────────────── */}
        {wizard.step === 4 && (
          <div className="space-y-5">
            <div>
              <h3 className="text-base font-semibold mb-1">
                {wizard.compensation_type === 'percent' ? 'How large a percentage?' : 'What is the fixed fee?'}
              </h3>
              <p className="text-sm text-muted-foreground">
                {wizard.compensation_type === 'percent'
                  ? 'The percentages can add up to less than 100%, but never more.'
                  : `The amount is stored in ${showCurrency} for this lineup spot.`}
              </p>
            </div>

            <div className="relative">
              <Input
                type="number"
                min={0}
                step={wizard.compensation_type === 'percent' ? '0.5' : '100'}
                value={wizard.compensation_type === 'percent' ? wizard.compensation_percent : wizard.compensation_amount}
                onChange={(event) => setWizard((prev) => ({
                  ...prev,
                  [wizard.compensation_type === 'percent' ? 'compensation_percent' : 'compensation_amount']: event.target.value,
                }))}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !compensationValueMissing && !percentOverflow) {
                    next()
                  }
                }}
                placeholder={wizard.compensation_type === 'percent' ? 'e.g. 25' : 'e.g. 3500'}
                className="h-11 pr-14 text-base"
              />
              <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-sm font-medium text-muted-foreground">
                {wizard.compensation_type === 'percent' ? '%' : showCurrency}
              </span>
            </div>

            {wizard.compensation_type === 'percent' && (
              <div className={cn(
                'rounded-xl border px-3 py-2 text-sm',
                percentOverflow ? 'border-destructive/20 bg-destructive/5 text-destructive' : 'border-border bg-muted/20 text-muted-foreground'
              )}>
                {percentOverflow
                  ? `This allocation would come to ${formatPercent(projectedPercentTotal)}%. That is too high.`
                  : `${formatPercent(projectedPercentTotal)}% will be allocated in total if you save this spot.`}
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              <Button variant="ghost" size="sm" onClick={back}>
                ← Back
              </Button>
              <Button onClick={next} disabled={compensationValueMissing || percentOverflow} size="sm">
                Next →
              </Button>
            </div>
          </div>
        )}

        {/* ── Step 5: Gender + confirm ───────────────────────────────────── */}
        {wizard.step === 5 && (
          <div className="space-y-5">
            <div>
              <h3 className="text-base font-semibold mb-1">Gender requirement?</h3>
              <p className="text-sm text-muted-foreground">Filter on the artist&apos;s gender if it matters for this spot.</p>
            </div>
            {/* To kolonner, som energisteget: fire valg går opp i 2×2, og
                «Non-binary» får plass uten å brekke knappen. */}
            <div className="grid grid-cols-2 gap-2">
              {GENDER_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() =>
                    setWizard((prev) => ({ ...prev, required_gender: opt.value }))
                  }
                  className={`h-14 rounded-xl border text-sm font-semibold transition-all flex flex-col items-center justify-center gap-0.5 ${
                    wizard.required_gender === opt.value
                      ? 'bg-primary text-primary-foreground border-primary ring-2 ring-primary/20'
                      : 'bg-muted/30 text-muted-foreground border-border hover:border-foreground/30 hover:bg-muted/50 hover:text-foreground'
                  }`}
                >
                  <span className="text-base">{opt.icon}</span>
                  <span>{opt.label}</span>
                </button>
              ))}
            </div>

            <div className="rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-xs">
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                <span className="text-muted-foreground">Role: <strong className="text-foreground">{wizard.role_name}</strong></span>
                <span className="text-muted-foreground">Energy: <strong className="text-foreground">{ENERGY_LABELS[wizard.energy_level]}</strong></span>
                <span className="text-muted-foreground">Fee: <strong className="text-foreground">{compensationSummary(wizard, showCurrency)}</strong></span>
                <span className="text-muted-foreground">Gender: <strong className="text-foreground">{GENDER_LABELS[wizard.required_gender]}</strong></span>
              </div>
            </div>

            {percentOverflow && (
              <div className="rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                The total would be {formatPercent(projectedPercentTotal)}%. It has to be 100% or lower.
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              <Button variant="ghost" size="sm" onClick={back}>
                ← Back
              </Button>
              <Button onClick={onSubmit} disabled={isSubmitting || percentOverflow} size="sm">
                {isSubmitting ? 'Adding…' : 'Add ✓'}
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
