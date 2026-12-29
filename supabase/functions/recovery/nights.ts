// Turns the lists that the iPhone Shortcut sends into one row per night. No I/O, so it can be tested on its own.
const ZONE = 'America/Denver'; // for dates sent without an offset

export class BadInput extends Error {}

// Shortcuts joins a list with line breaks.
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : String(v ?? '').split(/\r?\n/)).map((s) => s.trim()).filter(Boolean);

const wallFormat = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
// Local wall time, as "2026-12-28T06:27:46" read as if it were UTC.
function wallOf(ms: number) {
  const p = Object.fromEntries(wallFormat.formatToParts(ms).map((x) => [x.type, x.value]));
  return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`);
}

// "2026-12-28T06:27:46-07:00" or the iPhone's own "Dec 28, 2026 at 6:27 AM", as local wall time in ms.
export function when(text: string): number {
  const s = text.replace(/[\u202f\u00a0]/g, ' ').replace(' at ', ' ').replace(/,\s+(?=\d{1,2}:)/, ' ');
  if (!/\d:\d\d/.test(s)) throw new BadInput(`"${text}" has no time. Turn the time on for that date in the Shortcut.`);
  const zoned = /(Z|[+-]\d\d:?\d\d)$/.test(s);
  const t = Date.parse(zoned ? s : `${s}${/^\d{4}-\d\d-\d\d/.test(s) ? '' : ' '}${/^\d{4}-\d\d-\d\d/.test(s) ? 'Z' : 'UTC'}`);
  if (Number.isNaN(t)) throw new BadInput(`"${text}" isn't a date I can read.`);
  return zoned ? wallOf(t) : t;
}

function same(name: string, ...lists: string[][]) {
  if (new Set(lists.map((l) => l.length)).size > 1) throw new BadInput(`The ${name} lists don't match (${lists.map((l) => l.length).join(', ')}). Check their fields in the Shortcut.`);
}
const number = (s: string) => {
  const n = parseFloat(s.replace(',', '.'));
  if (!Number.isFinite(n)) throw new BadInput(`"${s}" isn't a number. Set that field to Value in the Shortcut.`);
  return n;
};
const HOUR = 36e5;
const iso = (t: number) => new Date(t).toISOString().slice(0, 19);
const hourOf = (t: number) => new Date(t).getUTCHours();

export type Night = { date: string; hrv_ms?: number; resting_hr?: number; sleep_min?: number; sleep_start?: string; sleep_end?: string };

export function nights(b: Record<string, unknown>): Night[] {
  const [hv, hs, rv, rs, sv, ss, se] = ['hrv', 'hrv_start', 'rhr', 'rhr_start', 'sleep', 'sleep_start', 'sleep_end'].map((k) => list(b[k]));
  same('HRV', hv, hs); same('resting heart rate', rv, rs); same('sleep', sv, ss, se);
  const out = new Map<string, Night>();
  const row = (date: string) => out.get(date) ?? out.set(date, { date }).get(date)!;

  // Asleep stretches, joined into sessions wherever they are under 3 hours apart.
  const asleep = sv.map((v, i) => ({ v, a: when(ss[i]), b: when(se[i]) }))
    .filter((x) => /core|deep|rem|asleep/i.test(x.v) && x.b > x.a).sort((x, y) => x.a - y.a);
  const sessions: { a: number; b: number; ms: number }[] = [];
  for (const x of asleep) {
    const last = sessions[sessions.length - 1];
    if (last && x.a - last.b < 3 * HOUR) { last.ms += Math.max(0, x.b - Math.max(x.a, last.b)); last.b = Math.max(last.b, x.b); }
    else sessions.push({ a: x.a, b: x.b, ms: x.b - x.a });
  }
  // The oldest session may be the tail of a night that the Shortcut's date range cut.
  if (sessions.length && hourOf(sessions[0].a) >= 2 && hourOf(sessions[0].a) < 12) sessions.shift();
  const hrv = hv.map((v, i) => ({ v: number(v), t: when(hs[i]) }));
  for (const s of sessions) {
    if ((hourOf(s.a) >= 9 && hourOf(s.a) < 18) || s.ms < 2 * HOUR) continue; // a nap, or a doze on the couch
    const n = row(iso(s.b).slice(0, 10)), min = Math.round(s.ms / 6e4);
    if (min <= (n.sleep_min ?? 0)) continue;
    const in_ = hrv.filter((h) => h.t >= s.a && h.t <= s.b + 6e4).map((h) => h.v);
    Object.assign(n, { sleep_min: min, sleep_start: iso(s.a), sleep_end: iso(s.b),
      hrv_ms: in_.length ? Math.round((in_.reduce((a, c) => a + c, 0) / in_.length) * 10) / 10 : undefined });
  }
  // One resting heart rate per day; the latest wins.
  rv.map((v, i) => ({ v: number(v), t: when(rs[i]) })).sort((x, y) => x.t - y.t).forEach((r) => { row(iso(r.t).slice(0, 10)).resting_hr = Math.round(r.v); });
  return [...out.values()].filter((n) => n.sleep_min || n.resting_hr).sort((a, c) => (a.date < c.date ? -1 : 1));
}

// Every list has one item: the Shortcut's Find actions are limited to 1.
export const limited = (b: Record<string, unknown>) => ['hrv', 'rhr', 'sleep'].every((k) => list(b[k]).length === 1);

// What the Shortcut shows on the phone.
export function summary(rows: Night[], today: string) {
  const n = rows.find((r) => r.date === today);
  const has = [n?.hrv_ms && `HRV ${Math.round(n.hrv_ms)}`, n?.resting_hr && `resting HR ${n.resting_hr}`,
    n?.sleep_min && `slept ${Math.floor(n.sleep_min / 60)}h ${String(n.sleep_min % 60).padStart(2, '0')}`].filter(Boolean);
  if (has.length) return `Saved: ${has.join(', ')}`;
  return rows.length ? 'Nothing from last night. Earlier nights are saved.' : 'No recovery data found. Check that Shortcuts can read Health.';
}
export const localToday = (now = Date.now()) => iso(wallOf(now)).slice(0, 10);
