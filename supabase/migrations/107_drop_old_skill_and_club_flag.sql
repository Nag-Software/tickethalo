-- ============================================================
-- Migrasjon 107: de gamle kolonnene for nivå og klubbflagg går ut
--
-- Kjøres først når main kjører koden fra segment 1 og 2 (2026-12-09).
-- Ingen kode leser eller skriver kolonnene under lenger.
--
--  - club_artists.skill_level_override og show_requirements.min_skill_level:
--    tekstverdiene Low / Medium / High. Erstattet av tallene 1–6 i
--    skill_override og min_skill (migrasjon 104). Triggerne som holdt dem
--    i takt mens main skrev de gamle, fjernes sammen med dem.
--  - club_artists.is_flagged, flag_reason, flagged_at: klubbens flagg.
--    Erstattet av fast komiker eller gjest (migrasjon 103), og en søker
--    utenfor lista må godkjennes før auto-bookingen tar hen med. Ingen var
--    flagget da dette ble kjørt.
--
-- Flagget på selve komikeren (artists.is_flagged), som superadmin setter,
-- står urørt.
-- ============================================================

drop trigger if exists club_artists_sync_skill_override on club_artists;
drop function if exists sync_club_artist_skill_override();

drop trigger if exists show_requirements_sync_min_skill on show_requirements;
drop function if exists sync_requirement_min_skill();

alter table club_artists drop column if exists skill_level_override;
alter table show_requirements drop column if exists min_skill_level;

-- Indeksen på klubb + ikke flagget (migrasjon 043) faller med kolonnen.
-- idx_club_artists_club (035) dekker oppslag på klubb.
drop index if exists idx_club_artists_club_flagged;
alter table club_artists drop column if exists is_flagged;
alter table club_artists drop column if exists flag_reason;
alter table club_artists drop column if exists flagged_at;
