// Receives HRV, resting heart rate and sleep from the athlete's iPhone Shortcut and stores one row per night.
// JWT check off: the Shortcut can't sign in, so it sends a key made in the app (new_recovery_key). The database keeps its SHA-256.
// The answer is plain text, because the Shortcut shows it as it is. It never logs what it receives.
import { BadInput, limited, localToday, nights, summary } from './nights.ts';

const say = (text: string, status = 200) => new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return say('Set the method to POST in the Shortcut.', 405);
  try {
    const raw = await req.text();
    if (raw.length > 2e6) return say('Too much data. Use a shorter date range.', 413);
    let body: Record<string, unknown>;
    try { body = JSON.parse(raw); } catch { return say('Set Request Body to JSON in the Shortcut.', 400); }
    const key = String(body?.key ?? '').trim();
    if (!key) return say('The key is missing in the Shortcut.', 401);
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)))].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (limited(body)) return say('Only 1 sample of each type arrived, so nothing was saved. Turn off Limit in all three Find Health Samples actions.', 400);
    const rows = nights(body);
    const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/store_recovery`, {
      method: 'POST',
      headers: { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_key_sha256: hash, p_rows: rows }),
    });
    if (!r.ok) throw new Error(`Saving failed (${r.status})`);
    if (!(await r.json())) return say('Wrong key. Make a new one in the training app and paste it into the Shortcut.', 401);
    return say(summary(rows, localToday()));
  } catch (e) {
    if (e instanceof BadInput) return say(e.message, 400);
    console.error(e instanceof Error ? e.message : 'Unknown error');
    return say("Couldn't save. Try again in a minute.", 502);
  }
});
