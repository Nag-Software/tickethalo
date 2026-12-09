#!/usr/bin/env node
// Testdata for faste komikere, gjester, nivå 1–6 og søknader (segment 1 og 2).
//
//   node scripts/segment-test-data.mjs create
//   node scripts/segment-test-data.mjs delete
//
// Det finnes bare én Supabase (produksjon), så alt her er merket TEST og
// bruker @example.com-adresser, der ingen e-post kommer frem. Komikerne må
// være `approved` for at auto-bookingen skal se dem, og er derfor synlige i
// Discover til `delete` er kjørt. Showet publiseres aldri.
//
// Passordene genereres og skrives til `.env.segment-test.local`
// (gitignorert) — aldri i git eller chat.

import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const CREDENTIALS_FILE = join(ROOT, '.env.segment-test.local')
const CLUB_SLUG = 'test-segment'
const SHOW_SLUG = 'test-segment-show'
const EMAIL_PREFIX = 'segtest-'
const CLUB_EMAIL = `${EMAIL_PREFIX}club@example.com`

// roster: null = ikke på klubbens liste (må godkjennes).
const COMEDIANS = [
  { key: 'rita', name: 'TEST Rita Fast', roster: 'regular', skill: 5, applied: false },
  { key: 'rolf', name: 'TEST Rolf Fast', roster: 'regular', skill: null, applied: false },
  { key: 'lars', name: 'TEST Lars Nivå1', roster: 'regular', skill: 1, applied: false },
  { key: 'gry', name: 'TEST Gry Gjest', roster: 'guest', skill: 6, applied: false },
  { key: 'gunnar', name: 'TEST Gunnar Gjest', roster: 'guest', skill: 4, applied: true },
  { key: 'nina', name: 'TEST Nina Ny', roster: null, skill: null, applied: true },
]
const COMEDIAN_LOGIN = 'rita'

function loadEnv() {
  const text = readFileSync(join(ROOT, '.env.local'), 'utf8')
  for (const line of text.split('\n')) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^["']|["']$/g, '')
  }
}

const password = () => `${randomBytes(12).toString('base64url')}-Aa1`

async function must(promise, what) {
  const { data, error } = await promise
  if (error) throw new Error(`${what}: ${error.message}`)
  return data
}

async function createLogin(db, email, fullName, role) {
  const secret = password()
  const { user } = await must(db.auth.admin.createUser({ email, password: secret, email_confirm: true }), email)
  const profile = await must(
    db.from('profiles').insert({ auth_user_id: user.id, email, full_name: fullName, role }).select('id').single(),
    `profil ${email}`,
  )
  return { userId: user.id, profileId: profile.id, secret }
}

async function create(db) {
  if (existsSync(CREDENTIALS_FILE)) throw new Error(`${CREDENTIALS_FILE} finnes alt — kjør delete først.`)

  const club = await must(
    db.from('clubs').insert({ name: 'TEST Segment Klubb', slug: CLUB_SLUG, city: 'Oslo', country: 'NO' }).select('id').single(),
    'klubb',
  )
  const owner = await createLogin(db, CLUB_EMAIL, 'TEST Klubbeier', 'owner')
  await must(db.from('club_memberships').insert({ club_id: club.id, profile_id: owner.profileId }), 'medlemskap')

  const date = new Date(Date.now() + 21 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  const show = await must(
    db.from('shows')
      .insert({ club_id: club.id, title: 'TEST Segment Show', slug: SHOW_SLUG, date, start_time: '20:00', venue_name: 'TEST Scene', status: 'booking', submissions_audience: 'everyone' })
      .select('id')
      .single(),
    'show',
  )
  const requirement = await must(
    db.from('show_requirements')
      .insert({ show_id: show.id, role_name: 'stand-up', quantity: 2, min_skill: 3, lineup_position: 1, submissions_open: true })
      .select('id')
      .single(),
    'plass',
  )

  let comedianSecret = ''
  for (const comedian of COMEDIANS) {
    const email = `${EMAIL_PREFIX}${comedian.key}@example.com`
    let authUserId = null
    if (comedian.key === COMEDIAN_LOGIN) {
      const login = await createLogin(db, email, comedian.name, 'artist')
      authUserId = login.userId
      comedianSecret = login.secret
    }
    const artist = await must(
      db.from('artists')
        .insert({ auth_user_id: authUserId, full_name: comedian.name, stage_name: comedian.name, email, city: 'Oslo', country: 'NO', category: ['stand-up'], status: 'approved' })
        .select('id')
        .single(),
      comedian.name,
    )
    if (comedian.roster) {
      await must(
        db.from('club_artists').insert({ club_id: club.id, artist_id: artist.id, category: ['stand-up'], booking_type: comedian.roster, skill_override: comedian.skill }),
        `liste ${comedian.name}`,
      )
    }
    if (comedian.applied) {
      await must(
        db.from('show_submissions').insert({ show_id: show.id, show_requirement_id: requirement.id, artist_id: artist.id, source: 'open_call', status: 'pending' }),
        `søknad ${comedian.name}`,
      )
    }
  }

  writeFileSync(
    CREDENTIALS_FILE,
    [
      '# Testinnlogginger. Laget av scripts/segment-test-data.mjs.',
      `SEGTEST_CLUB_EMAIL=${CLUB_EMAIL}`,
      `SEGTEST_CLUB_PASSWORD=${owner.secret}`,
      `SEGTEST_COMEDIAN_EMAIL=${EMAIL_PREFIX}${COMEDIAN_LOGIN}@example.com`,
      `SEGTEST_COMEDIAN_PASSWORD=${comedianSecret}`,
      '',
    ].join('\n'),
    { mode: 0o600 },
  )
  console.log(`Laget klubb ${club.id}, show ${show.id}. Innloggingene står i ${CREDENTIALS_FILE}.`)
}

async function remove(db) {
  const testUsers = []
  for (let page = 1; ; page++) {
    const { users } = await must(db.auth.admin.listUsers({ page, perPage: 1000 }), 'brukerliste')
    testUsers.push(...users.filter((user) => user.email?.startsWith(EMAIL_PREFIX) && user.email.endsWith('@example.com')))
    if (users.length < 1000) break
  }

  // Showet før klubben og komikerne, så plasser, tilbud og søknader går med.
  const club = await must(db.from('clubs').select('id').eq('slug', CLUB_SLUG).maybeSingle(), 'klubb')
  if (club) await must(db.from('shows').delete().eq('club_id', club.id), 'show')
  await must(db.from('artists').delete().like('email', `${EMAIL_PREFIX}%@example.com`), 'komikere')
  if (club) await must(db.from('clubs').delete().eq('id', club.id), 'klubb')
  for (const user of testUsers) await must(db.auth.admin.deleteUser(user.id), `bruker ${user.email}`)

  if (existsSync(CREDENTIALS_FILE)) rmSync(CREDENTIALS_FILE)
  console.log(`Slettet ${testUsers.length} testinnlogging(er)${club ? ' og klubben' : ''}.`)
}

loadEnv()
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const command = process.argv[2]
if (command === 'create') await create(db)
else if (command === 'delete') await remove(db)
else {
  console.error('Bruk: node scripts/segment-test-data.mjs create|delete')
  process.exit(1)
}
