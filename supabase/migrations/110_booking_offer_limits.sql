-- Flytting gjør et tilbud manuelt. Behold opprinnelig plass for dagskvoten.
alter table public.booking_offers add column auto_sent_requirement_id uuid;
update public.booking_offers set auto_sent_requirement_id = show_requirement_id
where source = 'auto' and sent_at is not null;

create index booking_offers_auto_sent_day
  on public.booking_offers (auto_sent_requirement_id, sent_at)
  where auto_sent_requirement_id is not null;
create index booking_offers_spot_open
  on public.booking_offers (show_requirement_id) where status = 'sent';

comment on column public.booking_scoring_config.rush_days is
  'Days before the lineup deadline to warn the booker. Does not change offer limits.';
comment on column public.booking_scoring_config.offers_per_day is
  'Maximum new automatic offers per spot per Europe/Oslo calendar day, excluding declines.';

create or replace function public.enforce_spot_offer_limits()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare
  daily_limit integer;
  open_limit integer;
  local_day date;
begin
  if tg_op = 'INSERT' then
    new.auto_sent_requirement_id := null;
  else
    new.auto_sent_requirement_id := old.auto_sent_requirement_id;
    if old.status = 'sent' and old.show_requirement_id = new.show_requirement_id then
      return new;
    end if;
  end if;
  if new.status <> 'sent' then return new; end if;

  perform pg_advisory_xact_lock(hashtextextended(new.show_requirement_id::text, 110));
  select offers_per_day, offers_per_slot into daily_limit, open_limit
    from public.booking_scoring_config where id = 'default';
  if daily_limit is null or open_limit is null then
    raise exception 'Booking limits are unavailable.';
  end if;

  if (select count(*) from public.booking_offers
      where show_requirement_id = new.show_requirement_id and status = 'sent'
        and (expires_at is null or expires_at > now())) >= open_limit then
    raise exception 'This spot has reached its open offer limit.';
  end if;

  if new.source = 'auto' and tg_op = 'INSERT' then
    new.sent_at := now();
    new.auto_sent_requirement_id := new.show_requirement_id;
    local_day := (new.sent_at at time zone 'Europe/Oslo')::date;
    if (select count(*) from public.booking_offers
        where auto_sent_requirement_id = new.show_requirement_id and status <> 'declined'
          and sent_at >= (local_day::timestamp at time zone 'Europe/Oslo')
          and sent_at < ((local_day + 1)::timestamp at time zone 'Europe/Oslo')) >= daily_limit then
      raise exception 'This spot has reached its daily offer limit.';
    end if;
  end if;
  return new;
end;
$$;

create trigger enforce_spot_offer_limits
before insert or update of status, show_requirement_id, auto_sent_requirement_id on public.booking_offers
for each row execute function public.enforce_spot_offer_limits();
