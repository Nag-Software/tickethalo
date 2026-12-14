-- ============================================================
-- Migrasjon 109: «Medium» energy på lineup-plassene
--
-- Tom, ClickUp «Line Up fane»: plassene skal ha fire valg,
-- Any – High – Medium – Low. Komikerne har hatt «medium» siden
-- migrasjon 010, men plassene kunne ikke be om det.
--
-- «uncertain» blir stående i regelen, så gamle rader ikke brytes, men
-- appen tilbyr det ikke lenger: en plass ber ikke om «ukjent» energi.
-- ============================================================

alter table show_requirements drop constraint if exists show_requirements_energy_level_check;

alter table show_requirements
  add constraint show_requirements_energy_level_check
    check (energy_level in ('any', 'high', 'medium', 'low', 'uncertain'));

-- Klubbens egen vurdering av komikeren hadde ingen regel. Samme verdier
-- som på artists.
alter table club_artists drop constraint if exists club_artists_admin_energy_level_check;

alter table club_artists
  add constraint club_artists_admin_energy_level_check
    check (admin_energy_level is null or admin_energy_level in ('high', 'medium', 'low', 'uncertain'));
