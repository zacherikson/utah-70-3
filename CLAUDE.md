# Training calendar

Static PWA (no build) on GitHub Pages + Supabase (Postgres + Auth). The plan lives **only in the database**.
Plan changes are SQL through the Supabase MCP. Never put workouts, seeds or personal details in this repo.

## Files
- `index.html`, `app.js` (UI), `api.js` (auth + REST via `fetch`), `icons.js` (inline SVG icons), `sky.js` (which sky shows, from the calculated sunrise and sunset at Timpanogos), `score.js` (planned vs. actual and the scores; rules at the top of the file), `tabbar.js` (draggable tab pill; touch handling from Framework7, MIT), `styles.css`, `sw.js` (app-shell cache), `config.js` (URL + publishable key only)
- `supabase/migrations/` — schema history; add a new file for every schema change and apply it with `apply_migration`
- `supabase/functions/intervals/` — Edge Function that copies workouts from the athlete's Intervals.icu account into `activities` (key in the `INTERVALS_API_KEY` secret; never in this repo). Deployed separately with `deploy_edge_function`, JWT check off: it only answers the database's own token
- `supabase/functions/recovery/` — Edge Function that receives Apple Health data from the athlete's iPhone Shortcut (`nights.ts` turns it into nights) and answers with a line the Shortcut shows. JWT check off: it wants the key made in the app (tap the page title 4 times); the database keeps only its SHA-256
- `timp.webp` (Mount Timpanogos background, made by the athlete with ChatGPT; `icons/` are a square crop of it) is the sunset sky; `timp-dawn.webp`, `timp-midday.webp` and `timp-night.webp` are recolored from it and must line up with it exactly, `fonts/` (Figtree, SIL OFL)
- Sport colors: `COLORS` in `app.js`. Page colors: variables in `styles.css`. Keep both matched to `timp.webp`.
- The app's weeks run **Sunday to Saturday**, so on Sunday it shows the week ahead. Week and month views hide Sunday unless something other than rest is planned.
  Month view is one column per week, each under its point on the hours chart (`COL_*` in `app.js` and `.cols` in `styles.css` share the same numbers).
  The database still keys weeks by Monday (`weekly_focus.week_start`, `private.weekly_load`); with Sunday off, both cover the same training days.
- Deploy = push to `main`. Bump `CACHE` in `sw.js` only if you add/rename shell files or change a `.webp` (photos are served from the cache first).

## Schema (public)
`settings` — one row: `user_id`, `race_name`, `race_date`, `updated_at`. The app's countdown reads it.

`workouts`
| column | notes |
|---|---|
| `id` bigint identity | |
| `user_id` uuid | defaults to the owner; never set it by hand |
| `date` date | the workout day (no times) |
| `sort_order` smallint | order within a day, 0 first |
| `sport` | `swim` `bike` `run` `strength` `brick` `rest` `race` |
| `intensity` | `rest` `easy` `moderate` `hard` `race` (nullable) |
| `title` text | short, shown in week/month views |
| `duration_min` int | planned minutes; null for rest |
| `run_min` int | brick only: how many of `duration_min` are the run (the app splits ride/run time with it); null otherwise |
| `targets` text | 1–2 lines: zones, paces, watts |
| `details` text | full session; supports blank-line paragraphs, `- ` bullets, `**bold**` |
| `status` | `planned` `done` `skipped`; not shown or set in the app, leave as `planned` |
| `athlete_notes` text | athlete-written; don't overwrite |
| `created_at`, `updated_at` | `updated_at` set by trigger |

`activities` — completed workouts, copied hourly (pg_cron job `sync-activities`), and whenever the app opens or is pulled down (`sync_now`), from Intervals.icu, which gets them from COROS and Zwift. Never edit by hand; the next sync overwrites it.
`id`, `start_local`, `date`, `sport` (`swim` `bike` `run` `strength` `other`), `type`, `source`, `moving_sec`, `elapsed_sec`, `distance_m`, `avg_hr`, `max_hr`, `avg_watts`, `is_duplicate` (same session recorded twice: leave out of totals).
Sync right now: `select private.sync_activities();`, wait ~10 seconds, then read `activities`. More history: `private.sync_activities(60)` (days).
The answer, including workouts blocked because they came through Strava (`blocked`), is in `net._http_response`. Don't store data from the Strava connector here: its terms cap storage at 7 days.

`recovery` — one row per night: `date` (the morning he woke up), `hrv_ms` (SDNN, average while asleep), `resting_hr`, `sleep_min` (asleep only), `sleep_start`, `sleep_end` (local). Written only by the `recovery` function. A missing night means the watch wasn't worn or the Shortcut hasn't run; never fill it in. Not shown in the app and never part of a score. Compare with his own last 28 days, not single nights.

**Scores** are worked out in the app (`score.js`), not stored. Workout: 60% time done in the planned sport on the planned day, 40% heart rate (minus 10% per beat the average is over the cap). The cap is read from `targets`, so keep its wording: `HR under 145`, `HR 140-155`, and for a brick `Ride HR ..., run HR ...`. Intervals, tests, swims and anything `hard` score on time alone. Week = workouts weighted by planned minutes; overall = average of finished weeks. Unplanned workouts show as extras and don't count.
Until something from COROS has synced, a day without a record is "No data" and its week isn't scored. Move or change a workout before its day, not after, so scores stay honest.

`weekly_focus` — one cue per week, shown in the week view and on each day of that week. Read-only in the app; no row = nothing shown.
| column | notes |
|---|---|
| `user_id` uuid | defaults to the owner; never set it by hand |
| `week_start` date | the week's Monday (enforced); one row per week |
| `cue` text | max 60 characters: one thing to think about |
| `details` text | optional, max 400 characters: why and how; same formatting as workout `details` |

`plan_changes` — audit log written by trigger on `workouts` insert/update/delete: `workout_id`, `workout_date`, `op`, `source` (`app`/`sql`), `reason`, `old_row`, `new_row`, `changed_at`. Updates that only touch `status`/`athlete_notes` aren't logged. Not readable through the API; query via SQL.

`private.weekly_load` — view per Monday-start week: `planned_hours`, `hard_sessions`, `training_days` (ignore `done_hours`; status isn't tracked).

A rest day is a `sport = 'rest'` row. An empty day has no rows.

## Rules for editing workouts
1. **Set a reason in the same `execute_sql` call** so the change log explains itself:
   `select set_config('app.change_reason', '<why>', true);` (scoped to that call only).
   Optional: without it the change is still logged, with reason `(no reason given)`.
2. Read before writing: check the affected dates and `private.weekly_load` before and after.
3. Prefer `update` over delete+insert so history stays attached to one `id`.
4. Don't change `athlete_notes` unless the athlete asks; it's the athlete's record. Leave `status` as `planned`.
5. Every brick needs `run_min`, and it must change with `duration_min`. Clear it (null) if a brick becomes another sport.
   Keep `sort_order` contiguous within a day (0, 1, …).
6. Coaching guardrails: at most 15 planned hours in a week (the month chart's fixed scale, `WEEK_MAX` in `app.js`; change both together), at most 2 `hard` sessions per week (a race-type workout counts as hard), every 4th week is easy (~60–70% volume),
   no hard sessions on back-to-back days, build run volume gradually (≤ ~10%/week), and nothing heroic in the final 14 days before the race.
   Check training-day constraints with the athlete before moving sessions onto new days.
7. The app reads the whole table, so changes show up on the next app open (no deploy needed).
8. Show the athlete the proposed changes before bulk edits.

## Example SQL

Move a workout to another day:
```sql
select set_config('app.change_reason', 'Moved long ride: travel on Friday', true);
update workouts set date = '2027-01-16', sort_order = 0 where id = 123;
```

Replace a workout (keep the row, change the content):
```sql
select set_config('app.change_reason', 'Swapped threshold run for easy run: sore calf', true);
update workouts
set sport = 'run', intensity = 'easy', title = 'Easy run', duration_min = 40,
    targets = 'Z2, conversational',
    details = 'Flat route. Stop if the calf tightens.'
where id = 124;
```

Add a workout (second session of the day):
```sql
select set_config('app.change_reason', 'Added strength session', true);
insert into workouts (date, sort_order, sport, intensity, title, duration_min, targets, details)
values ('2027-01-14', 1, 'strength', 'easy', 'Core + hips', 25, null,
        E'- Dead bug 3×10\n- Side plank 3×30s/side\n- Single-leg glute bridge 3×12');
```

Delete a workout:
```sql
select set_config('app.change_reason', 'Removed: duplicate', true);
delete from workouts where id = 125;
```

Set a week's cue (one theme; check recent ones first so it doesn't repeat without a reason):
```sql
insert into weekly_focus (week_start, cue, details)
values ('2027-01-11', '<cue>', '<why and how>')
on conflict (user_id, week_start) do update set cue = excluded.cue, details = excluded.details;
```

Inspect:
```sql
select id, date, sort_order, sport, intensity, title, duration_min, status
from workouts where date between '2027-01-11' and '2027-01-17' order by date, sort_order;

select * from private.weekly_load where week_start >= current_date - 28;

select changed_at, op, workout_date, reason, old_row->>'title' as old_title, new_row->>'title' as new_title
from plan_changes order by changed_at desc limit 20;
```
