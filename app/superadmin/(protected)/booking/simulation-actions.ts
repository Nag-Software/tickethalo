'use server'

import { createAdminClient } from '@/lib/supabase/admin'
import { getAuthUser, getSessionProfile } from '@/lib/session'
import { loadBookingSettings } from '@/lib/booking-settings-store'
import { loadComedianPool } from '@/lib/booking-engine'
import { toSkillLevel } from '@/lib/artist-score'
import type { PoolComedian, PoolShow } from '@/lib/booking-pool'
import type { SimSpot } from '@/lib/booking-simulation'

/**
 * Henter komikerne simuleringen regner på. Leser bare — ingenting sendes,
 * og ingenting lagres.
 *
 * Bare superadmin: svaret har klubbens score for hver komiker, og den skal
 * aldri ut til en klubb eller en komiker.
 */
async function assertSuperadmin() {
  const user = await getAuthUser()
  if (!user) throw new Error('Not signed in.')
  const profile = await getSessionProfile(user.id)
  if (!profile || profile.role !== 'superadmin') throw new Error('Only superadmins can run simulations.')
}

export type SimulationData = {
  show: PoolShow
  /** Plassene på showet. Tomt for en tenkt kveld. */
  spots: Array<SimSpot & { id: string; position: number }>
  pool: PoolComedian[]
}

/** Hvor langt rundt datoen bookingene hentes: så vinduet kan endres fritt. */
const LOOKAROUND_DAYS = 365

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE = /^\d{4}-\d{2}-\d{2}$/

export async function loadSimulationAction(input: {
  clubId: string
  showId?: string | null
  date?: string | null
}): Promise<{ data: SimulationData } | { error: string }> {
  try {
    await assertSuperadmin()
    if (!UUID.test(input.clubId)) return { error: 'Choose a club.' }

    const db = createAdminClient()
    const settings = await loadBookingSettings(db)

    let show: PoolShow & { club_id: string }
    let spots: SimulationData['spots'] = []

    if (input.showId) {
      if (!UUID.test(input.showId)) return { error: 'Unknown show.' }
      const { data: row, error } = await db
        .from('shows')
        .select('id, date, start_time, club_id')
        .eq('id', input.showId)
        .eq('club_id', input.clubId)
        .maybeSingle()
      if (error || !row) return { error: 'Show not found at this club.' }
      show = { id: row.id, date: row.date, start_time: row.start_time, club_id: input.clubId }

      const { data: requirements } = await db
        .from('show_requirements')
        .select('id, role_name, quantity, lineup_position, energy_level, required_gender, min_skill')
        .eq('show_id', row.id)
        .order('lineup_position')
      spots = (requirements ?? []).map((req, index) => ({
        id: req.id,
        position: index + 1,
        role_name: req.role_name,
        quantity: req.quantity ?? 1,
        energy_level: req.energy_level ?? 'any',
        required_gender: req.required_gender ?? 'any',
        min_skill: toSkillLevel(req.min_skill),
      }))
    } else {
      const date = input.date && DATE.test(input.date) ? input.date : new Date().toISOString().slice(0, 10)
      // En tenkt kveld: ingen søknader, ingen egen plass i historikken.
      show = { id: '', date, start_time: '20:00', club_id: input.clubId }
    }

    const pool = await loadComedianPool(db, show, settings, { lookaroundDays: LOOKAROUND_DAYS })
    if (!pool) return { error: 'Could not load the comedians. Try again.' }

    return { data: { show: { id: show.id, date: show.date, start_time: show.start_time }, spots, pool } }
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Could not load the simulation.' }
  }
}
