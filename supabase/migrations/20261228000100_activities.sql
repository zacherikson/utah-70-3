-- Completed workouts, copied from the athlete's Intervals.icu account (fed by COROS and Zwift) every hour.
create table public.activities (
  id           text primary key,  -- the Intervals.icu id
  user_id      uuid not null default private.owner_id() references auth.users(id) on delete cascade,
  start_local  timestamp not null,  -- where the workout happened, so the day is the day the athlete saw
  date         date generated always as (start_local::date) stored,
  sport        text not null check (sport in ('swim','bike','run','strength','other')),
  type         text not null,  -- as the source calls it: VirtualRide, TrailRun, ...
  source       text not null,  -- COROS, ZWIFT, UPLOAD, ...
  moving_sec   int not null check (moving_sec >= 0),
  elapsed_sec  int check (elapsed_sec >= 0),
  distance_m   real,
  avg_hr       smallint,
  max_hr       smallint,
  avg_watts    smallint,
  is_duplicate boolean not null default false,  -- the same session recorded twice; leave these out of totals
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index activities_user_date on public.activities (user_id, date);
create trigger activities_updated_at before update on public.activities
  for each row execute function private.set_updated_at();

alter table public.activities enable row level security;
revoke all on public.activities from public, anon, authenticated;
grant select on public.activities to authenticated;
create policy activities_select_own on public.activities
  for select to authenticated using ((select auth.uid()) = user_id);

-- Called by the `intervals` Edge Function with everything Intervals.icu has from p_from on.
create function public.store_activities(p_from date, p_rows jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare v_count int;
begin
  insert into public.activities as a (id, start_local, sport, type, source, moving_sec, elapsed_sec, distance_m, avg_hr, max_hr, avg_watts)
  select id, start_local, sport, type, source, moving_sec, elapsed_sec, distance_m, avg_hr, max_hr, avg_watts
  from jsonb_to_recordset(p_rows) as r(id text, start_local timestamp, sport text, type text, source text, moving_sec int,
    elapsed_sec int, distance_m real, avg_hr smallint, max_hr smallint, avg_watts smallint)
  on conflict (id) do update set (start_local, sport, type, source, moving_sec, elapsed_sec, distance_m, avg_hr, max_hr, avg_watts)
    = (excluded.start_local, excluded.sport, excluded.type, excluded.source, excluded.moving_sec, excluded.elapsed_sec,
       excluded.distance_m, excluded.avg_hr, excluded.max_hr, excluded.avg_watts)
  where (a.start_local, a.sport, a.type, a.source, a.moving_sec, a.elapsed_sec, a.distance_m, a.avg_hr, a.max_hr, a.avg_watts)
    is distinct from (excluded.start_local, excluded.sport, excluded.type, excluded.source, excluded.moving_sec, excluded.elapsed_sec,
       excluded.distance_m, excluded.avg_hr, excluded.max_hr, excluded.avg_watts);

  -- Deleted or replaced on Intervals.icu. An empty answer deletes nothing, in case something went wrong there.
  if jsonb_array_length(p_rows) > 0 then
    delete from public.activities a
    where a.date >= p_from and not exists (select 1 from jsonb_array_elements(p_rows) r where r ->> 'id' = a.id);
  end if;

  -- Same sport, overlapping by more than half of the shorter one: keep the one with heart rate, then the longer one.
  update public.activities a set is_duplicate = d.dup
  from (
    select x.id, exists (
      select 1 from public.activities y
      where y.id <> x.id and y.user_id = x.user_id and y.sport = x.sport and y.date between x.date - 1 and x.date + 1
        and extract(epoch from least(x.start_local + make_interval(secs => coalesce(x.elapsed_sec, x.moving_sec)),
                                     y.start_local + make_interval(secs => coalesce(y.elapsed_sec, y.moving_sec)))
                             - greatest(x.start_local, y.start_local))
            > 0.5 * least(coalesce(x.elapsed_sec, x.moving_sec), coalesce(y.elapsed_sec, y.moving_sec))
        and (y.avg_hr is not null, y.moving_sec, y.id) > (x.avg_hr is not null, x.moving_sec, x.id)
    ) as dup
    from public.activities x where x.date >= p_from
  ) d
  where a.id = d.id and a.is_duplicate <> d.dup;

  select count(*) into v_count from public.activities where date >= p_from;
  return v_count;
end $$;
revoke all on function public.store_activities(date, jsonb) from public, anon, authenticated;
grant execute on function public.store_activities(date, jsonb) to service_role;

-- Sync now: select private.sync_activities();  (or with more days of history). The answer lands in net._http_response.
create function private.sync_activities(p_days int default 14) returns bigint
language sql security definer set search_path = '' as $$
  select net.http_post(
    'https://cbmfzdrkfxyhjodlnaay.supabase.co/functions/v1/intervals',
    body => jsonb_build_object('days', p_days),
    headers => jsonb_build_object('Content-Type', 'application/json',
      'x-function-token', (select decrypted_secret from vault.decrypted_secrets where name = 'intervals_function_token')),
    timeout_milliseconds => 30000)
$$;
revoke all on function private.sync_activities(int) from public, anon, authenticated;

create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('sync-activities', '17 * * * *', 'select private.sync_activities()');
