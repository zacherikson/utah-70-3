// Reads the athlete's own Intervals.icu account. Read-only: it only ever sends GET requests.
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

// What is connected, and what recent activities look like through the API. No names, emails, tokens or locations.
async function scan() {
  const athlete = await get('/athlete/0');
  const connections = Object.fromEntries(Object.entries(athlete).filter(([k, v]) =>
    /strava|coros|zwift|garmin|wahoo|polar|suunto/i.test(k) && !/token|secret|key|email|name|_id$/i.test(k) &&
    (typeof v === 'boolean' || (Array.isArray(v) && v.every((x) => typeof x === 'string')))));
  const list = await get(`/athlete/0/activities?oldest=${day(-21)}&newest=${day(1)}`);
  const fields = ['id', 'source', 'type', 'start_date_local', 'moving_time', 'elapsed_time', 'distance', 'average_heartrate',
    'max_heartrate', 'icu_average_watts', 'device_name', 'external_id', 'strava_id', '_note'];
  return {
    connections,
    activities: list.map((a: Record<string, unknown>) => Object.fromEntries(fields.filter((f) => a[f] != null).map((f) => [f, a[f]]))),
  };
}

Deno.serve(async (req) => {
  if (!(await allowed(req))) return new Response('Not allowed', { status: 401 });
  try {
    return Response.json(await scan());
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : 'Unknown error' }, { status: 502 });
  }
});
