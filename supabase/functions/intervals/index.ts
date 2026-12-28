// Copies workouts from the athlete's own Intervals.icu account into public.activities. It only reads from Intervals.icu.
// Callable only by this project's database, which sends a random token from Vault (see the intervals_caller migration).
const TOKEN_SHA256 = '5b75af0627e10be403477fbedfbaeaeb88c4674a6af7aaf6e9149192cd7847fb';
const API = 'https://intervals.icu/api/v1';

async function allowed(req: Request) {
  const token = req.headers.get('x-function-token') ?? '';
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
  return [...hash].map((b) => b.toString(16).padStart(2, '0')).join('') === TOKEN_SHA256;
}

async function get(path: string) {
  const key = (Deno.env.get('INTERVALS_API_KEY') ?? '').trim();
  if (!key) throw new Error('INTERVALS_API_KEY is not set');
  const r = await fetch(`${API}${path}`, { headers: { Authorization: `Basic ${btoa(`API_KEY:${key}`)}` } });
  if (!r.ok) throw new Error(`Intervals.icu answered ${r.status} for ${path.split('?')[0]}`);
  return r.json();
}

const day = (offset: number) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);

const SPORTS: Record<string, string> = {
  Run: 'run', TrailRun: 'run', VirtualRun: 'run', TrackRun: 'run',
  Ride: 'bike', VirtualRide: 'bike', GravelRide: 'bike', MountainBikeRide: 'bike', TrackRide: 'bike', Cyclocross: 'bike',
  Swim: 'swim', OpenWaterSwim: 'swim',
  WeightTraining: 'strength', Crossfit: 'strength', Workout: 'strength',
};
const whole = (v: unknown) => (typeof v === 'number' ? Math.round(v) : null);

// Copies the last `days` of workouts into public.activities. Ones that reached Intervals.icu through Strava come
// without any data (Strava's rules), so they are left out and only counted.
async function sync(days: number) {
  const from = day(-days);
  const list: Record<string, unknown>[] = await get(`/athlete/0/activities?oldest=${from}&newest=${day(1)}`);
  const open = list.filter((a) => a.source !== 'STRAVA' && a.type && a.start_date_local);
  const rows = open.map((a) => ({
    id: String(a.id), start_local: a.start_date_local, sport: SPORTS[a.type as string] ?? 'other', type: a.type, source: a.source ?? 'UNKNOWN',
    moving_sec: whole(a.moving_time) ?? whole(a.elapsed_time) ?? 0, elapsed_sec: whole(a.elapsed_time), distance_m: a.distance ?? null,
    avg_hr: whole(a.average_heartrate), max_hr: whole(a.max_heartrate), avg_watts: whole(a.icu_average_watts),
  }));
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/store_activities`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_from: from, p_rows: rows }),
  });
  if (!r.ok) throw new Error(`Saving failed (${r.status}): ${await r.text()}`);
  const blocked = list.filter((a) => a.source === 'STRAVA').map((a) => a.start_date_local);
  return { from, stored: await r.json(), blocked };
}

Deno.serve(async (req) => {
  if (!(await allowed(req))) return new Response('Not allowed', { status: 401 });
  try {
    const { days } = await req.json().catch(() => ({}));
    return Response.json(await sync(Math.min(Math.max(Math.round(Number(days)) || 14, 1), 400)));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : 'Unknown error' }, { status: 502 });
  }
});
