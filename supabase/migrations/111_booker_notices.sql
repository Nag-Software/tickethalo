alter table public.shows add column recurring boolean not null default false;
create index shows_recurring_review on public.shows (club_id, date)
  where recurring and status = 'draft' and deleted_at is null;

-- Access is through authenticated server actions and the scheduled job only.
create table public.booker_notices (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  show_id uuid not null references public.shows(id) on delete cascade,
  notice_key text not null,
  dismissed boolean not null default false,
  claimed_at timestamptz,
  sent_at timestamptz,
  primary key (profile_id, notice_key)
);
alter table public.booker_notices enable row level security;
create index booker_notices_show on public.booker_notices(show_id);
