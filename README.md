# Training calendar

A personal training calendar PWA. It opens to today's workout and has week and month views, done/skip status, notes, a race countdown, and offline read-only access. The design is built around `timp.webp`, a Mount Timpanogos illustration.

- **Frontend:** static HTML/CSS/JS (no build, no dependencies) on GitHub Pages: <https://zacherikson.github.io/utah-70-3/>
- **Backend:** Supabase free plan (Postgres + Auth). There's no custom server.
- **Plan edits:** SQL through the Supabase MCP. See [CLAUDE.md](CLAUDE.md). No code change or redeploy is needed.

## Why no framework
The app is a few hundred lines across four files. Without a build step there's nothing to install, upgrade or break: deploying is `git push`.
`api.js` calls Supabase's Auth and REST endpoints with `fetch`, so there's no client library to keep up to date.

## Setup (new Supabase project)
1. Create a project. Apply `supabase/migrations/*.sql` in filename order, using the MCP `apply_migration` tool or the SQL editor.
2. **Authentication → Users → Add user → Create new user:** enter an email and password, and tick *Auto Confirm User*.
3. **Authentication → Sign In / Providers:** turn off *Allow new users to sign up*.
4. **Authentication → URL Configuration:** set the Site URL to `https://zacherikson.github.io/utah-70-3/`.
5. Insert the single settings row (via SQL/MCP, never in the repo):
   ```sql
   insert into settings (user_id, race_name, race_date)
   select id, '<race name>', '<yyyy-mm-dd>' from auth.users limit 1;
   ```
6. Put the project URL and **publishable** key in `config.js`. Never commit the secret/service_role key.
7. Optional MCP access, scoped to the project:
   `claude mcp add --transport http supabase "https://mcp.supabase.com/mcp?project_ref=<ref>"`

## Editing the plan from claude.ai (phone)
1. claude.ai → **Settings → Connectors** → add **Supabase** and authorize the org that owns this project.
2. claude.ai → **Settings → Profile → personal preferences**: add a short block saying that the training plan lives in
   Supabase project `<ref>`, table `public.workouts` (not the device calendar), asking for a change reason, and
   a link to [CLAUDE.md](CLAUDE.md). Preferences apply to every new chat, including ones opened from the lock-screen button.
3. Test: "add an easy 40 min run tomorrow to my training plan", then reopen the app.

## Deploy
GitHub Pages: **Settings → Pages → Deploy from a branch → `main` / root**. Every push to `main` deploys.
The service worker is network-first with a 2.5 s fallback to its cache, so a deploy shows on the next launch and the app still opens offline.
If you add or rename a file the app loads, add it to `SHELL` in `sw.js` and bump `CACHE`.

## Local dev
```bash
python3 -m http.server 8000
```
Then open <http://localhost:8000/>. All paths are relative, so the `/utah-70-3/` subpath needs no configuration.

## Security model
- Row-level security is on for every table. The `anon` role has no grants.
- A signed-in user can `select` their own `settings`, `workouts` and `weekly_focus`, and `update` only `status` and `athlete_notes`.
- `plan_changes` isn't reachable through the API at all.
- Public signups are disabled, so the only account is the one created in the dashboard.
- Logged-out check (should return `[]` or a permission error, never rows):
  ```bash
  curl -s "$URL/rest/v1/workouts?select=*" -H "apikey: $PUBLISHABLE_KEY"
  ```

## If the Supabase project pauses
Free projects pause after about 7 days without activity. Opening the app counts as activity.

1. Open the Supabase dashboard, select the project, and click **Restore project**. It takes a few minutes. The data, URL and keys don't change, so the app works again with no changes.
2. If restore isn't offered (projects paused for more than 90 days can't be restored), download the backup from the paused project's page. Then create a new project, repeat **Setup**, restore the `workouts`/`settings`/`weekly_focus`/`plan_changes` data from the backup, and update `config.js` with the new URL and key.
3. Insurance: occasionally ask Claude to export the plan (`select json_agg(w) from workouts w`). Keep that file outside this public repo.
