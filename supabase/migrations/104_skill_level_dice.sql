-- ============================================================
-- Migrasjon 104: skill level 1–6 (terningkast)
--
-- Low / Medium / High blir tallene 1–6 (ClickUp «Line Up fane» og «På en
-- komiker sin side», 2026-12-09). En plass krever et tall eller høyere.
--
--  - club_artists.skill_override: klubbens eget valg. Null = Auto, følger
--    scoren (se `skillLevelFromScore`, 3 for en som ikke er vurdert).
--  - show_requirements.min_skill: minstekravet på plassen. Null = alle.
--
-- Eksisterende verdier oversettes Low → 3, Medium → 4, High → 5. «Low» som
-- krav på en plass betydde «alle», og blir null.
--
-- De gamle tekstkolonnene står til koden på main er over på de nye.
-- Så lenge main skriver til dem, kopierer triggerne under verdien over i
-- den nye kolonnen. Begge fjernes i en egen migrasjon etterpå.
-- ============================================================

alter table club_artists
  add column if not exists skill_override smallint;
alter table club_artists
  drop constraint if exists club_artists_skill_override_check;
alter table club_artists
  add constraint club_artists_skill_override_check
  check (skill_override is null or skill_override between 1 and 6);

alter table show_requirements
  add column if not exists min_skill smallint;
alter table show_requirements
  drop constraint if exists show_requirements_min_skill_check;
alter table show_requirements
  add constraint show_requirements_min_skill_check
  check (min_skill is null or min_skill between 1 and 6);

update club_artists
set skill_override = case skill_level_override
  when 'low' then 3 when 'medium' then 4 when 'high' then 5 end
where skill_level_override is not null and skill_override is null;

update show_requirements
set min_skill = case min_skill_level
  when 'medium' then 4 when 'high' then 5 end
where min_skill_level is not null and min_skill is null;

-- Overgangen: main skriver fortsatt de gamle kolonnene.
create or replace function sync_club_artist_skill_override() returns trigger
language plpgsql as $$
begin
  if (tg_op = 'INSERT' and new.skill_level_override is not null)
     or (tg_op = 'UPDATE' and new.skill_level_override is distinct from old.skill_level_override) then
    new.skill_override := case new.skill_level_override
      when 'low' then 3 when 'medium' then 4 when 'high' then 5 end;
  end if;
  return new;
end;
$$;

drop trigger if exists club_artists_sync_skill_override on club_artists;
create trigger club_artists_sync_skill_override
  before insert or update on club_artists
  for each row execute function sync_club_artist_skill_override();

create or replace function sync_requirement_min_skill() returns trigger
language plpgsql as $$
begin
  if (tg_op = 'INSERT' and new.min_skill_level is not null)
     or (tg_op = 'UPDATE' and new.min_skill_level is distinct from old.min_skill_level) then
    new.min_skill := case new.min_skill_level
      when 'medium' then 4 when 'high' then 5 end;
  end if;
  return new;
end;
$$;

drop trigger if exists show_requirements_sync_min_skill on show_requirements;
create trigger show_requirements_sync_min_skill
  before insert or update on show_requirements
  for each row execute function sync_requirement_min_skill();
