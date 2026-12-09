-- ============================================================
-- Migrasjon 105: «Medium (or better)» på en plass blir 3, ikke 4
--
-- Migrasjon 104 gjorde gamle Medium-krav til 4. En komiker som ikke er
-- vurdert står på 3 (som Medium før), og slapp da ikke lenger inn på
-- plasser hen slapp inn på før. Eieren valgte 3 (2026-12-09), så de samme
-- komikerne fortsatt kvalifiserer. Klubbenes egne valg av nivå på
-- komikerne er uendret: Low 3, Medium 4, High 5.
-- ============================================================

update show_requirements
set min_skill = 3
where min_skill_level = 'medium' and min_skill = 4;

create or replace function sync_requirement_min_skill() returns trigger
language plpgsql as $$
begin
  if (tg_op = 'INSERT' and new.min_skill_level is not null)
     or (tg_op = 'UPDATE' and new.min_skill_level is distinct from old.min_skill_level) then
    new.min_skill := case new.min_skill_level
      when 'medium' then 3 when 'high' then 5 end;
  end if;
  return new;
end;
$$;
