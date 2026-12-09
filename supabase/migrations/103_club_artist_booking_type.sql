-- ============================================================
-- Migrasjon 103: fast komiker eller gjest
--
-- Klubben skiller mellom komikere den booker jevnlig og gjester
-- (ClickUp «På en komiker sin side», 2026-12-09):
--
--  - regular: med i auto-bookingen som før. Standard, så alle som står
--    på en klubbs liste i dag fortsetter som før.
--  - guest: står på klubbens liste og kan bookes for hånd, men
--    auto-bookeren foreslår hen bare på et show hen har søkt på.
--  - Per klubb, som resten av klubbens vurdering.
-- ============================================================

alter table club_artists
  add column if not exists booking_type text not null default 'regular';

alter table club_artists
  drop constraint if exists club_artists_booking_type_check;

alter table club_artists
  add constraint club_artists_booking_type_check
  check (booking_type in ('regular', 'guest'));
