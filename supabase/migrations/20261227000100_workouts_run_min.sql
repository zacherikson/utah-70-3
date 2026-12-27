-- Brick days: how many of duration_min are the run. The app splits ride/run time with it.
alter table public.workouts
  add column run_min int,
  add constraint workouts_run_min_check
    check (run_min is null or (sport = 'brick' and run_min > 0 and run_min < duration_min));

-- Same as before, with run_min added to the logged plan columns.
create or replace function private.log_workout_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_source text := case when auth.uid() is not null then 'app' else 'sql' end;
  v_reason text := coalesce(
    nullif(current_setting('app.change_reason', true), ''),
    case when auth.uid() is null then '(no reason given)' end
  );
  v_old jsonb;
  v_new jsonb;
  plan_cols text[] := array['date','sort_order','sport','intensity','title','duration_min','run_min','targets','details'];
begin
  if tg_op in ('UPDATE','DELETE') then v_old := to_jsonb(old); end if;
  if tg_op in ('INSERT','UPDATE') then v_new := to_jsonb(new); end if;

  if tg_op = 'UPDATE' and (
    select bool_and(v_old -> c is not distinct from v_new -> c) from unnest(plan_cols) as c
  ) then
    return null;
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

revoke all on function private.log_workout_change() from public, anon, authenticated;
