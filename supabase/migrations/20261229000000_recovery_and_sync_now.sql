-- Nightly recovery from Apple Health, sent by an iPhone Shortcut through the `recovery` Edge Function,
-- and a way for the app to fetch new workouts right away instead of waiting for the hourly job.

create table public.recovery (
  user_id     uuid not null default private.owner_id() references auth.users(id) on delete cascade,
  date        date not null,  -- the morning the athlete woke up
  hrv_ms      numeric(5,1) check (hrv_ms > 0),  -- SDNN, average of the readings taken while asleep
  resting_hr  smallint check (resting_hr between 20 and 150),  -- Apple's value for the day; it can still move until midnight
  sleep_min   smallint check (sleep_min between 1 and 1440),  -- asleep only, awake time left out
  sleep_start timestamp,  -- local time
  sleep_end   timestamp,
  updated_at  timestamptz not null default now(),
  primary key (user_id, date)
);
create trigger recovery_updated_at before update on public.recovery
  for each row execute function private.set_updated_at();
alter table public.recovery enable row level security;
revoke all on public.recovery from public, anon, authenticated;
grant select on public.recovery to authenticated;
create policy recovery_select_own on public.recovery
  for select to authenticated using ((select auth.uid()) = user_id);

-- The Shortcut's key. Only its SHA-256 is kept, so the key itself is seen once, in the app.
create table private.recovery_key (
  only_row   boolean primary key default true check (only_row),
  key_sha256 text not null,
  created_at timestamptz not null default now()
);
-- The latest sync that was asked for.
create table private.sync_state (
  only_row     boolean primary key default true check (only_row),
  request_id   bigint not null,
  requested_at timestamptz not null default now()
);
revoke all on private.recovery_key, private.sync_state from public, anon, authenticated;

create function private.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select auth.uid()) = (select user_id from public.settings limit 1), false)
$$;

-- At most one sync per 30 seconds: asking again sooner returns the one already under way.
create function private.request_sync() returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_id bigint;
begin
  perform pg_advisory_xact_lock(703001);
  select request_id into v_id from private.sync_state where requested_at > now() - interval '30 seconds';
  if v_id is null then
    v_id := private.sync_activities();
    insert into private.sync_state (request_id) values (v_id)
    on conflict (only_row) do update set request_id = excluded.request_id, requested_at = now();
  end if;
  return v_id;
end $$;

-- App: ask for new workouts, then check sync_done(id) until it is true.
create function public.sync_now() returns bigint
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_owner() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return private.request_sync();
end $$;
create function public.sync_done(p_id bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_owner() and exists (select 1 from net._http_response where id = p_id)
$$;

-- App: a new key for the Shortcut. The one before stops working.
create function public.new_recovery_key() returns text
language plpgsql security definer set search_path = '' as $$
declare v_key text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  if not private.is_owner() then raise exception 'Not allowed' using errcode = '42501'; end if;
  insert into private.recovery_key (key_sha256) values (encode(extensions.digest(v_key, 'sha256'), 'hex'))
  on conflict (only_row) do update set key_sha256 = excluded.key_sha256, created_at = now();
  return v_key;
end $$;

-- Edge Function only. False = wrong key. A night only ever gains data: a later, partial read of it changes nothing.
create function public.store_recovery(p_key_sha256 text, p_rows jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from private.recovery_key where key_sha256 = p_key_sha256) then return false; end if;
  insert into public.recovery as r (user_id, date, hrv_ms, resting_hr, sleep_min, sleep_start, sleep_end)
  select (select user_id from public.settings limit 1), date, hrv_ms, resting_hr, sleep_min, sleep_start, sleep_end
  from jsonb_to_recordset(p_rows) as x(date date, hrv_ms numeric, resting_hr smallint, sleep_min smallint, sleep_start timestamp, sleep_end timestamp)
  on conflict (user_id, date) do update set
    resting_hr = coalesce(excluded.resting_hr, r.resting_hr),
    hrv_ms      = case when excluded.sleep_min >= coalesce(r.sleep_min, 0) then coalesce(excluded.hrv_ms, r.hrv_ms) else r.hrv_ms end,
    sleep_start = case when excluded.sleep_min >= coalesce(r.sleep_min, 0) then excluded.sleep_start else r.sleep_start end,
    sleep_end   = case when excluded.sleep_min >= coalesce(r.sleep_min, 0) then excluded.sleep_end else r.sleep_end end,
    sleep_min   = case when excluded.sleep_min >= coalesce(r.sleep_min, 0) then excluded.sleep_min else r.sleep_min end;
  perform private.request_sync();
  return true;
end $$;

revoke all on function private.is_owner(), private.request_sync() from public, anon, authenticated;
revoke all on function public.sync_now(), public.sync_done(bigint), public.new_recovery_key(), public.store_recovery(text, jsonb) from public, anon, authenticated;
grant execute on function public.sync_now(), public.sync_done(bigint), public.new_recovery_key() to authenticated;
grant execute on function public.store_recovery(text, jsonb) to service_role;
