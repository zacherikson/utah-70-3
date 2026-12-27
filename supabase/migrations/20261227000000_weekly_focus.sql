-- One cue per training week, shown in the week view and on Today. Written via SQL; read-only in the app.
create table public.weekly_focus (
  user_id    uuid not null default private.owner_id() references auth.users(id) on delete cascade,
  week_start date not null check (extract(isodow from week_start) = 1),  -- always a Monday
  cue        text not null check (char_length(cue) between 1 and 60),
  details    text check (char_length(details) <= 400),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, week_start)
);

create trigger weekly_focus_updated_at before update on public.weekly_focus
  for each row execute function private.set_updated_at();

alter table public.weekly_focus enable row level security;
revoke all on public.weekly_focus from public, anon, authenticated;
grant select on public.weekly_focus to authenticated;

create policy weekly_focus_select_own on public.weekly_focus
  for select to authenticated using ((select auth.uid()) = user_id);
