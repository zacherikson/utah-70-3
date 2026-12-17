-- Training calendar schema. Single-user app; Claude edits the plan via SQL (MCP).
-- Helpers live in schema `private`, which is not exposed through the Data API.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ---------------------------------------------------------------- settings
create table public.settings (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  race_name  text not null,
  race_date  date not null,
  updated_at timestamptz not null default now()
);
create unique index settings_singleton on public.settings ((true));  -- one row max

-- Owner for inserts: the logged-in user, else the single settings row (SQL/MCP writes).
create function private.owner_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.uid(), (select user_id from public.settings limit 1))
$$;

-- ---------------------------------------------------------------- workouts
create table public.workouts (
  id            bigint generated always as identity primary key,
  user_id       uuid not null default private.owner_id() references auth.users(id) on delete cascade,
  date          date not null,
  sort_order    smallint not null default 0,
  sport         text not null check (sport in ('swim','bike','run','strength','brick','rest','race')),
  intensity     text check (intensity in ('rest','easy','moderate','hard','race')),
  title         text not null,
  duration_min  int check (duration_min >= 0),
  targets       text,
  details       text,
  status        text not null default 'planned' check (status in ('planned','done','skipped')),
  athlete_notes text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index workouts_user_date on public.workouts (user_id, date, sort_order);

create function private.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger workouts_updated_at before update on public.workouts
  for each row execute function private.set_updated_at();
create trigger settings_updated_at before update on public.settings
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------- plan_changes
create table public.plan_changes (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references auth.users(id) on delete cascade,
  workout_id   bigint,            -- no FK: log survives deletes
  workout_date date,
  op           text not null check (op in ('insert','update','delete')),
  source       text not null check (source in ('app','sql')),
  reason       text,
  old_row      jsonb,
  new_row      jsonb,
  changed_at   timestamptz not null default now()
);
create index plan_changes_workout on public.plan_changes (workout_id);
create index plan_changes_changed_at on public.plan_changes (changed_at desc);

-- Logs plan edits. Skips updates that only touch status / athlete_notes.
-- SQL writes (no logged-in user) must set a reason in the same transaction:
--   select set_config('app.change_reason', 'why', true);
create function private.log_workout_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_reason text := nullif(current_setting('app.change_reason', true), '');
  v_source text := case when auth.uid() is not null then 'app' else 'sql' end;
  v_old jsonb;
  v_new jsonb;
  plan_cols text[] := array['date','sort_order','sport','intensity','title','duration_min','targets','details'];
begin
  if tg_op in ('UPDATE','DELETE') then v_old := to_jsonb(old); end if;
  if tg_op in ('INSERT','UPDATE') then v_new := to_jsonb(new); end if;

  if tg_op = 'UPDATE' and (
    select bool_and(v_old -> c is not distinct from v_new -> c) from unnest(plan_cols) as c
  ) then
    return null;
  end if;

  if v_source = 'sql' and v_reason is null then
    raise exception 'Plan change needs a reason. Run in the same transaction: select set_config(''app.change_reason'', ''<why>'', true);';
  end if;

  insert into public.plan_changes (user_id, workout_id, workout_date, op, source, reason, old_row, new_row)
  values (
    coalesce(v_new ->> 'user_id', v_old ->> 'user_id')::uuid,
    coalesce(v_new ->> 'id', v_old ->> 'id')::bigint,
    coalesce(v_new ->> 'date', v_old ->> 'date')::date,
    lower(tg_op), v_source, v_reason, v_old, v_new
  );
  return null;
end $$;

create trigger workouts_log after insert or update or delete on public.workouts
  for each row execute function private.log_workout_change();

-- ---------------------------------------------------------------- weekly load (for Claude, not exposed)
create view private.weekly_load as
select
  date_trunc('week', date)::date                                   as week_start,  -- Monday
  round(sum(coalesce(duration_min, 0)) / 60.0, 1)                  as planned_hours,
  count(*) filter (where intensity in ('hard','race'))             as hard_sessions,
  count(distinct date) filter (where sport <> 'rest')              as training_days,
  round(sum(coalesce(duration_min, 0)) filter (where status = 'done') / 60.0, 1) as done_hours
from public.workouts
group by 1
order by 1;

-- ---------------------------------------------------------------- security
alter table public.settings     enable row level security;
alter table public.workouts     enable row level security;
alter table public.plan_changes enable row level security;

revoke all on public.settings, public.workouts, public.plan_changes from public, anon, authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;

-- App (logged in) can read its plan and settings, and update only status + notes.
grant select on public.settings, public.workouts to authenticated;
grant update (status, athlete_notes) on public.workouts to authenticated;

create policy settings_select_own on public.settings
  for select to authenticated using ((select auth.uid()) = user_id);
create policy workouts_select_own on public.workouts
  for select to authenticated using ((select auth.uid()) = user_id);
create policy workouts_update_own on public.workouts
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
-- plan_changes: RLS on, no policies, no grants → invisible to the API. Read it via SQL.
