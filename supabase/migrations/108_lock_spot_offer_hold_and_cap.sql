-- ============================================================
-- Migrasjon 108: låst plass, ventetid før tilbud og tak på åpne tilbud
--
-- 1. show_requirements.locked
--    Bookeren kan låse en plass («Lock spot»). Auto-bookeren sender aldri
--    tilbud på en låst plass. Bookeren fyller den selv.
--
-- 2. shows.offers_hold_until
--    Etter Start booking eller lagret kø venter motoren ti minutter før
--    tilbudene går ut. Rot bookeren rydder i rett etterpå, når da aldri
--    komikerne. Bookeren får ikke vite om ventetiden (Tom, ClickUp
--    «Auto-booking»). /api/cron/booking-release sender tilbudene når tiden
--    er ute.
--
-- 3. booking_scoring_config.max_open_offers_per_comedian
--    Hvor mange ubesvarte tilbud fra motoren én komiker kan ha i samme
--    klubb samtidig, på tvers av show. Uten taket fikk de samme komikerne
--    tilbud på hvert eneste show som startet samme dag, fordi køen er den
--    samme. Motoren hopper over den som har nådd taket. Triggeren under er
--    sikkerhetsnettet: to kjøringer som går samtidig, kan ikke begge sende.
--    0 = av.
-- ============================================================

alter table show_requirements
  add column if not exists locked boolean not null default false;

comment on column show_requirements.locked is
  'Bookeren har låst plassen. Auto-bookeren sender aldri tilbud på den.';

alter table shows
  add column if not exists offers_hold_until timestamptz;

comment on column shows.offers_hold_until is
  'Motoren sender ingen nye tilbud før dette tidspunktet. Settes ti minutter '
  'fram av Start booking og lagret kø. Null = ingen venting.';

create index if not exists idx_shows_offers_hold_until
  on shows (offers_hold_until)
  where offers_hold_until is not null;

alter table booking_scoring_config
  add column if not exists max_open_offers_per_comedian integer not null default 2
    check (max_open_offers_per_comedian between 0 and 20);

comment on column booking_scoring_config.max_open_offers_per_comedian is
  'Ubesvarte tilbud fra motoren én komiker kan ha i samme klubb samtidig. 0 = av.';

-- Oppslaget triggeren gjør: komikerens åpne tilbud.
create index if not exists idx_booking_offers_artist_open
  on booking_offers (artist_id)
  where status = 'sent';

create or replace function enforce_open_offer_cap()
returns trigger
language plpgsql
as $$
declare
  offer_club uuid;
  cap integer;
  open_count integer;
begin
  -- Bare motorens egne tilbud. Bookeren kan alltid velge selv.
  if new.status <> 'sent' or new.source <> 'auto' then
    return new;
  end if;

  select club_id into offer_club from shows where id = new.show_id;
  if offer_club is null then
    return new;
  end if;

  select max_open_offers_per_comedian into cap
    from booking_scoring_config where id = 'default';
  if cap is null or cap <= 0 then
    return new;
  end if;

  -- Én om gangen per komiker og klubb. Låsen holdes til transaksjonen er
  -- ferdig, så en innsetting som venter her, teller med den forrige.
  perform pg_advisory_xact_lock(hashtextextended(new.artist_id::text || ':' || offer_club::text, 108));

  select count(*) into open_count
    from booking_offers o
    join shows s on s.id = o.show_id
   where o.artist_id = new.artist_id
     and o.status = 'sent'
     and o.show_id <> new.show_id
     and s.club_id = offer_club
     and s.deleted_at is null
     and (o.expires_at is null or o.expires_at > now());

  if open_count >= cap then
    raise exception 'open_offer_cap: comedian % already has % open offers in club %', new.artist_id, open_count, offer_club
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

drop trigger if exists booking_offers_open_offer_cap on booking_offers;
create trigger booking_offers_open_offer_cap
  before insert on booking_offers
  for each row execute function enforce_open_offer_cap();
