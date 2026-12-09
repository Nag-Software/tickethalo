-- ============================================================
-- Migrasjon 106: komikeren melder seg av en bekreftet plass
--
-- En komiker kan melde seg av et show fram til 48 timer før det starter.
-- Plassen settes på pause (`rebook_paused_at`, migrasjon 094), og klubben
-- får en e-post med to valg: la Tickethalo booke en ny komiker, eller ikke.
--
-- Raden her er avmeldingen og svaret på den. `token` står i lenkene i
-- e-posten, så klubben kan svare uten å logge inn — samme grep som
-- `booking_offers.token`. `decision` er null til klubben har svart:
-- `rebook` = motoren fyller plassen, `keep` = ingenting skjer.
--
-- Additivt. Ingen kode som kjører nå leser tabellen.
-- ============================================================

create table if not exists spot_withdrawals (
  id                  uuid primary key default gen_random_uuid(),
  confirmed_spot_id   uuid not null references confirmed_spots(id) on delete cascade,
  show_id             uuid not null references shows(id) on delete cascade,
  show_requirement_id uuid references show_requirements(id) on delete set null,
  artist_id           uuid not null references artists(id) on delete cascade,
  token               text unique not null default encode(gen_random_bytes(32), 'hex'),
  reason              text,
  decision            text check (decision in ('rebook', 'keep')),
  decided_at          timestamptz,
  created_at          timestamptz not null default now()
);

create unique index if not exists spot_withdrawals_confirmed_spot_id_key
  on spot_withdrawals(confirmed_spot_id);

create index if not exists idx_spot_withdrawals_show_id
  on spot_withdrawals(show_id);

-- Bare tjenestenøkkelen leser og skriver. Klubben svarer gjennom tokenet.
alter table spot_withdrawals enable row level security;

comment on table spot_withdrawals is
  'Komikere som meldte seg av en bekreftet plass, og klubbens svar på om plassen skal bookes på nytt.';
