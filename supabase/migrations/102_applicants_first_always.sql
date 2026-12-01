-- ============================================================
-- Migrasjon 102: søkerne først, alltid
--
-- Tom (2026-12-01): med «Open for submissions» på foreslo «Book line-up»
-- ingen komikere, med mindre «Based on submissions» også var krysset av.
-- Nå gjelder det alltid: plassene åpne for søknader fylles som de andre,
-- med søkerne først. Ingenting sendes før bookeren bekrefter.
--
-- Koden leser ikke lenger `shows.suggest_from_submissions`. Kolonnen står
-- til den kan fjernes, satt til true så den ikke lyver om hvordan det er.
--
-- Plasser åpne for søknader som allerede har en dag 1 (åpnet etter at
-- bookingen startet), nullstilles — samme som avkrysningen gjorde. Ellers
-- ville motoren tatt dem opp i neste kjøring og sendt tilbud uten at
-- bookeren har sagt ja. De står nå under «Fill the remaining spots».
-- ============================================================

update show_requirements r
set auto_started_at = null
from shows s
where s.id = r.show_id
  and r.submissions_open = true
  and r.auto_started_at is not null
  and s.suggest_from_submissions = false;

alter table shows alter column suggest_from_submissions set default true;
update shows set suggest_from_submissions = true where suggest_from_submissions = false;

comment on column shows.suggest_from_submissions is
  'Utgått (migrasjon 102): søkerne kommer alltid først. Leses ikke av koden.';
