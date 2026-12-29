import { initTabbarHighlight } from './tabbar.js';
import { isSignedIn, signIn, signOut, rest, SignedOut } from './api.js';
import { ICONS } from './icons.js';
import { SUPABASE_URL } from './config.js';
import { paintSky } from './sky.js';
import { compare, weekResult } from './score.js';

// ---------------------------------------------------------------- dates (phone-local)
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const addMonths = (s, n) => { const d = parse(s); return iso(new Date(d.getFullYear(), d.getMonth() + n, 1)); };
const today = () => iso(new Date());
// Weeks run Sunday to Saturday: Sunday is the rest day that opens the new week.
const weekStart = (s) => { const d = parse(s); d.setDate(d.getDate() - d.getDay()); return iso(d); };
const dayDiff = (a, b) => {
  const [x, y] = [a, b].map((s) => { const [Y, M, D] = s.split('-').map(Number); return Date.UTC(Y, M - 1, D); });
  return Math.round((y - x) / 864e5);
};
const fmt = (s, o) => parse(s).toLocaleDateString(undefined, o);

// ---------------------------------------------------------------- state
const CACHE_KEY = 'tc.data';
const SPORTS = {
  swim: 'Swim', bike: 'Bike', run: 'Run', strength: 'Strength', brick: 'Brick', rest: 'Rest', race: 'Race',
};
const icon = (sport) => ICONS[sport] ?? '';
let data = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); // { workouts, activities, settings, focus, syncedAt }
let view = 'day';
let focus = today();
let syncing = false;
let syncError = null;
let toastTimer;

const $app = document.getElementById('app');
const $tabs = document.getElementById('tabs');
const showTab = initTabbarHighlight($tabs);
const $tabButtons = [...$tabs.querySelectorAll('button')];
const $sky = document.getElementById('sky');

// ---------------------------------------------------------------- helpers
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const dur = (m) => (!m ? '' : m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${m % 60 ? ` ${pad(m % 60)}` : ''}`);
const hours = (m) => `${(m / 60).toFixed(1).replace(/\.0$/, '')} h`;

// Tiny formatter for `details`: paragraphs, "- " bullet lists, **bold**.
function md(text) {
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  return String(text ?? '').trim().split(/\n\s*\n/).map((block) => {
    const lines = block.split('\n');
    if (lines.every((l) => /^\s*[-•]\s+/.test(l))) {
      return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-•]\s+/, ''))}</li>`).join('')}</ul>`;
    }
    return `<p>${lines.map(inline).join('<br>')}</p>`;
  }).join('');
}

function byDate() {
  const m = new Map();
  for (const w of data?.workouts ?? []) (m.get(w.date) ?? m.set(w.date, []).get(w.date)).push(w);
  return m;
}

// ---------------------------------------------------------------- sport colors and time splits
const COLORS = {
  swim: '#86b6ff', bike: '#ffc397', run: '#ff6fa8', strength: '#c3a6ff', race: '#fff1a8',
};
const INK = '#101a46';

// A workout's time by sport: [{ sport, min }]. Bricks are ride + run (run_min), ride first.
function parts(w) {
  const min = w.duration_min || 0;
  if (w.sport !== 'brick') return [{ sport: w.sport, min }];
  const run = w.run_min || 0;
  return [{ sport: 'bike', min: min - run }, { sport: 'run', min: run }];
}
// Same, for a whole day, merged by sport. Rest is left out.
function dayParts(items) {
  const out = [];
  for (const p of items.filter((w) => w.sport !== 'rest').flatMap(parts)) {
    const same = out.find((x) => x.sport === p.sport);
    if (same) same.min += p.min; else out.push({ ...p });
  }
  return out;
}
const minutes = (items) => items.reduce((a, w) => a + (w.duration_min || 0), 0);

// Planned vs. actual for everything loaded (score.js). Worked out again when the data or the day changes.
let compared = null; // { data, day, byId, extras }
function results() {
  const day = today();
  if (compared?.data !== data || compared.day !== day) compared = { data, day, ...compare(data?.workouts ?? [], data?.activities ?? [], day) };
  return compared;
}
const resultsOf = (items) => items.map((w) => results().byId.get(w.id)).filter(Boolean);
// The week that starts on this Sunday.
function weekOf(sun, map) {
  return weekResult(resultsOf(Array.from({ length: 7 }, (_, i) => map.get(addDays(sun, i)) ?? []).flat()));
}
// Average of all finished weeks that could be scored.
function overall(map) {
  const t = today(), suns = new Set([...map.keys()].map(weekStart));
  const scores = [...suns].filter((s) => addDays(s, 6) < t).map((s) => weekOf(s, map).score).filter((s) => s != null);
  return scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
}
const NAMES = { VirtualRide: 'Zwift ride', Ride: 'Ride', Run: 'Run', TrailRun: 'Trail run', VirtualRun: 'Treadmill run', Swim: 'Swim', OpenWaterSwim: 'Open water swim', WeightTraining: 'Strength' };
const extraLine = (date) => {
  const list = results().extras.get(date) ?? [];
  return list.length ? `Extra: ${esc(list.map((a) => `${NAMES[a.type] ?? a.type}, ${dur(Math.round(a.moving_sec / 60)) || '1 min'}`).join('; '))}` : '';
};
// "61 of 60 min", "1h 57 of 2h 15"
const ofPlan = (act, plan, tag = (x) => x) => (plan <= 90 ? `${tag(act)} of ${plan} min` : `${tag(dur(act) || '0 min')} of ${dur(plan)}`);
const icons = (ps) => ps.map((p) => icon(p.sport)).join('');

// Smooth SVG path through points.
function curve(pts, k = 0.42) {
  const n = (v) => v.toFixed(1);
  return pts.slice(1).reduce((d, [x, y], i) => {
    const [a, b] = pts[i]; const dx = (x - a) * k;
    return `${d}C${n(a + dx)} ${n(b)} ${n(x - dx)} ${n(y)} ${n(x)} ${n(y)}`;
  }, `M${n(pts[0][0])} ${n(pts[0][1])}`);
}

// weekly_focus rows are keyed by the week's Monday.
const focusFor = (date) => (data?.focus ?? []).find((f) => f.week_start === addDays(weekStart(date), 1));

function toast(msg) {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.append(el); }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2500);
}

// ---------------------------------------------------------------- sync
async function sync(manual = false) {
  if (syncing || !isSignedIn()) return;
  syncing = true; syncError = null; render();
  try {
    const [workouts, settings, weekly, activities] = await Promise.all([
      rest('workouts?select=*&order=date.asc,sort_order.asc,id.asc'),
      rest('settings?select=race_name,race_date'),
      // Nice-to-have: if it fails, keep the last loaded cues and still sync the plan.
      rest('weekly_focus?select=week_start,cue,details&order=week_start.asc').catch((e) => {
        if (e instanceof SignedOut) throw e;
        return data?.focus ?? [];
      }),
      // Completed workouts, same rule.
      rest(ACTIVITIES).catch((e) => {
        if (e instanceof SignedOut) throw e;
        return data?.activities ?? [];
      }),
    ]);
    data = { workouts, activities, settings: settings[0] ?? null, focus: weekly, syncedAt: Date.now() };
    localStorage.setItem(CACHE_KEY, JSON.stringify(data));
  } catch (e) {
    if (e instanceof SignedOut) { data = null; localStorage.removeItem(CACHE_KEY); }
    else syncError = navigator.onLine ? 'Sync failed' : 'Offline';
    if (manual && syncError) toast(syncError);
  } finally {
    syncing = false; render();
  }
}

// Asks the database to fetch new workouts from Intervals.icu now (otherwise it does so hourly) and waits until it has.
const pause = (ms) => new Promise((res) => setTimeout(res, ms));
const ACTIVITIES = 'activities?select=date,sport,type,source,moving_sec,avg_hr&is_duplicate=is.false&order=start_local.asc';
let fetching = null;
function fetchNew() {
  if (!isSignedIn() || !navigator.onLine) return Promise.resolve(false);
  fetching ??= (async () => {
    const id = await rest('rpc/sync_now', { method: 'POST', body: '{}' });
    for (let i = 0; i < 14; i++) {
      await pause(700);
      if (await rest('rpc/sync_done', { method: 'POST', body: JSON.stringify({ p_id: id }) })) return true;
    }
    return false;
  })().catch(() => false).finally(() => { fetching = null; });
  return fetching;
}
// On opening: the page shows at once, and changes later only if a workout did.
async function freshen() {
  if (!(await fetchNew()) || !data) return;
  const activities = await rest(ACTIVITIES).catch(() => null);
  if (!activities || !data || JSON.stringify(activities) === JSON.stringify(data.activities)) return;
  data = { ...data, activities };
  localStorage.setItem(CACHE_KEY, JSON.stringify(data));
  if (!document.activeElement?.matches('textarea')) render(); // don't close the keyboard on a note
}

async function patchWorkout(id, patch) {
  const w = data.workouts.find((x) => x.id === id);
  const before = { ...w };
  Object.assign(w, patch); render();
  try {
    const [row] = await rest(`workouts?id=eq.${id}`, {
      method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify(patch),
    });
    Object.assign(w, row);
    localStorage.setItem(CACHE_KEY, JSON.stringify(data));
    return true;
  } catch (e) {
    Object.assign(w, before);
    toast(e instanceof SignedOut ? 'Signed out' : navigator.onLine ? 'Save failed' : 'Offline: changes not saved');
    return false;
  } finally {
    render();
  }
}

// ---------------------------------------------------------------- views
function header(title) {
  const s = data?.settings;
  const n = s ? dayDiff(today(), s.race_date) : null;
  const days = n == null || n < 0 ? '' : n === 0 ? 'Race day' : `T−${n}`;
  return `<header class="top"><h1 data-act="title">${title}</h1>
    <span class="days" aria-label="${n} days to race">${days}</span>
    <a class="ask" href="https://claude.ai/new" target="_blank" rel="noopener" aria-label="Ask Claude">${ICONS.ai}</a></header>`;
}

function nav(label, prev, next, extra = '') {
  return `<div class="nav">
    <button data-act="go" data-to="${prev}" aria-label="Previous">‹</button>
    <div class="label">${label}${extra}</div>
    <button data-act="go" data-to="${next}" aria-label="Next">›</button></div>`;
}

// `lead` = the day's first workout: its title already sits over the mountain, so the card holds the rest.
function card(w, lead = false) {
  const r = results().byId.get(w.id);
  const settled = r && r.status !== 'todo';
  const editable = navigator.onLine;
  const rest = w.sport === 'rest';
  const title = lead ? '' : `<div class="meta">${icons(parts(w))}<h2>${esc(w.title || 'Rest day')}</h2><span class="dur">${dur(w.duration_min)}</span></div>
    ${w.intensity === 'hard' || w.intensity === 'race' ? `<p class="effort">${w.intensity}</p>` : ''}`;
  const short = w.targets && w.targets.length <= 22 && !w.targets.includes('\n');
  const body = `${w.targets ? `<div class="targets ${short ? 'big' : ''}">${md(w.targets)}</div>` : ''}
    ${w.details ? `<div class="details">${md(w.details)}</div>` : ''}`;
  if (rest) return title || body.trim() ? `<article class="card">${title}${body}</article>` : '';
  return `${settled ? resultCard(w, r, lead) : ''}<article class="card noted ${settled ? 'after' : ''}" data-id="${w.id}">${settled ? '<p class="plan">The plan</p>' : title}${body}
    <details class="notes" ${w.athlete_notes ? 'open' : ''}><summary>Note</summary>
      <textarea rows="3" aria-label="Note" placeholder="How did it go?" ${editable ? '' : 'disabled'}>${esc(w.athlete_notes)}</textarea>
      <button data-act="notes" ${editable ? '' : 'disabled'}>Save note</button>
    </details></article>`;
}

// What happened, once a workout is recorded or its day has passed.
function resultCard(w, r, lead) {
  const name = lead ? '' : `<p class="which">${icons(parts(w))}${esc(w.title)}</p>`;
  if (r.status === 'nodata') return `<article class="card result">${name}<h3>No data</h3><p class="why">Nothing has synced for this day, so it isn't scored.</p></article>`;
  if (r.status === 'missed') return `<article class="card result">${name}<div class="head"><h3 class="warn">Missed</h3><span>Score <b>0</b></span></div></article>`;
  const meters = r.pieces.map((p) => {
    const which = r.pieces.length > 1 ? `${SPORTS[p.sport]} ` : '';
    const label = (s) => { const t = which + s; return t[0].toUpperCase() + t.slice(1); };
    const pos = (v) => Math.min(Math.max(((v - p.cap + 35) / 70) * 100, 3), 97); // the cap sits in the middle
    return `<div class="line"><span>${label('time')}</span><b>${ofPlan(p.act, p.plan)}</b></div>
      <div class="meter time" style="--c:${COLORS[p.sport] ?? COLORS.race}"><i style="width:${Math.min(p.act / (p.plan || 1), 1) * 100}%"></i></div>
      ${p.hr ? `<div class="line"><span>${label('average heart rate')}</span><b class="${p.over ? 'warn' : ''}">${p.hr}${p.over ? `, ${p.over} over` : p.cap ? ', on target' : ''}</b></div>` : ''}
      ${p.hr && p.cap ? `<div class="meter hr"><i style="width:50%"></i><u class="${p.over ? 'warn' : ''}" style="left:${pos(p.hr)}%"></u></div><p class="cap">cap ${p.cap}</p>` : ''}`;
  }).join('');
  return `<article class="card result">${name}<div class="head"><h3>${ICONS.done}Done</h3><span>Score <b>${r.score}</b></span></div>${meters}</article>`;
}

// Day view: one tappable line for that day's week.
function cueLine(date) {
  const f = focusFor(date);
  return f ? `<button class="cue" data-act="week"><span>This week's focus</span><b>${esc(f.cue)}</b></button>` : '';
}

function dayView() {
  const t = today();
  const items = byDate().get(focus) ?? [];
  const isToday = focus === t;
  const title = isToday ? 'Today' : fmt(focus, { weekday: 'long' });
  const label = fmt(focus, { weekday: 'short', month: 'short', day: 'numeric' });
  const back = isToday ? '' : `<button class="link" data-act="go" data-to="${t}">Today</button>`;
  const [w, ...more] = items;
  const r0 = w && results().byId.get(w.id), done = r0?.status === 'done' ? r0 : null;
  const extra = extraLine(focus);
  const hero = !w ? '<h2>Nothing planned</h2>' : `
    <div class="kind">${icons(parts(w))}${w.sport === 'rest' ? 'Rest' : esc(w.intensity ? w.intensity[0].toUpperCase() + w.intensity.slice(1) : SPORTS[w.sport])}</div>
    <h2 class="${(w.title || '').length > 17 ? 'long' : ''}">${esc(w.title || 'Rest day')}</h2>
    ${w.duration_min ? `<p>${done ? ofPlan(done.act, done.plan) : dur(w.duration_min)}${w.sport === 'brick' && !done && w.run_min ? ` <span>${dur(w.duration_min - w.run_min)} ride, ${dur(w.run_min)} run</span>` : ''}</p>` : ''}`;
  return header(title) + `<div class="pane">${nav(label, addDays(focus, -1), addDays(focus, 1), back)}
    <section class="hero">${hero}</section>
    <section class="cards">${w ? card(w, true) : ''}${more.map((x) => card(x)).join('')}${extra ? `<p class="extra">${extra}</p>` : ''}${cueLine(focus)}</section></div>`;
}

// How a day turned out: 'done', 'todo', 'missed', 'nodata', or null when nothing was planned.
function dayStatus(items) {
  const all = resultsOf(items).map((r) => r.status);
  return ['done', 'todo', 'missed', 'nodata'].find((x) => all.includes(x)) ?? null;
}
const actual = (items) => resultsOf(items).reduce((a, r) => a + r.act, 0);

// Trail profile: one summit per training day, height = minutes, marker = sport (ring = split day).
// The hills and the solid line are what happened, or the plan where nothing has yet; the dotted line is the plan.
// Filled marker = done, outlined = to do, dashed = missed or no data.
function trail(days, t) {
  const W = 390, B = 182, n = days.length, s = W / n;
  const top = Math.max(100, ...days.map((d) => Math.max(d.min, d.shown)));
  const line = (key) => {
    const pts = [[0, B - 22]]; // every week starts and ends in the same valley, so two weeks meet while swiping
    days.forEach((d, i) => {
      pts.push([(i + 0.5) * s, d[key] ? B - 30 - (d[key] / top) * 95 : B - 24]);
      if (i < n - 1) pts.push([(i + 1) * s, B - 20 - (Math.min(d[key], days[i + 1][key]) / top) * 38]);
    });
    return curve([...pts, [W, B - 22]]);
  };
  const hills = line('shown');
  // Solid up to the last day that is decided, except over days without data.
  const last = days.findLastIndex((d) => d.status === 'done' || d.status === 'missed');
  const solid = days.map((d, i) => (i <= last && d.status !== 'nodata' ? `<rect x="${i * s - 0.5}" width="${s + 1}" height="200"/>` : '')).join('');
  const marker = (d, i) => {
    if (!d.min) return '';
    const done = d.status === 'done', gone = d.status === 'missed' || d.status === 'nodata';
    const high = d.status === 'missed' ? d.min : d.shown; // a missed day is marked where it should have been
    const cx = (i + 0.5) * s, cy = B - 30 - (high / top) * 95;
    const ps = done ? d.did : d.parts;
    const main = [...ps].sort((a, b) => b.min - a.min)[0];
    const real = gone ? [] : ps.filter((p) => p.min > 0);
    let ring = '';
    if (real.length > 1) {
      const R = 21, L = 2 * Math.PI * R, gap = 3;
      let at = 0;
      // Smallest part first so it starts at the top right.
      ring = [...real].sort((a, b) => a.min - b.min).map((p) => {
        const len = (p.min / real.reduce((a, x) => a + x.min, 0)) * L;
        const seg = `<circle cx="${cx}" cy="${cy}" r="${R}" stroke="${COLORS[p.sport]}" stroke-dasharray="${Math.max(len - gap, 2)} ${L}" stroke-dashoffset="${-at}"/>`;
        at += len;
        return seg;
      }).join('');
      ring = `<circle cx="${cx}" cy="${cy}" r="25" fill="${INK}"/><g fill="none" stroke-width="5" transform="rotate(-60 ${cx} ${cy})">${ring}</g>`;
    }
    const lift = ring ? 33 : 28, c = COLORS[main.sport], r = ring ? 15.5 : 19;
    return `${ring || (gone ? '' : `<circle cx="${cx}" cy="${cy}" r="22" fill="${INK}"/>`)}
      <circle cx="${cx}" cy="${cy}" r="${done ? r : r - 1}" ${done ? `fill="${c}"` : `fill="${INK}" fill-opacity="${gone ? 0.6 : 1}" ${ring ? '' : `stroke="${c}" stroke-width="2" ${gone ? 'stroke-dasharray="4 4"' : ''}`}`}/>
      <g transform="translate(${cx - 10} ${cy - 10})" color="${done ? INK : c}">${icon(main.sport).replace('<svg ', '<svg width="20" height="20" ')}</g>
      <text x="${cx}" y="${cy - lift}" class="min ${d.status === 'missed' ? 'warn' : ''}">${d.status === 'missed' ? 0 : d.status === 'nodata' ? '–' : d.shown}</text>`;
  };
  return `<svg class="profile" viewBox="0 0 390 200" aria-hidden="true">
    <defs><linearGradient id="hill" gradientUnits="userSpaceOnUse" x1="0" y1="57" x2="0" y2="186"><stop offset="0" stop-color="var(--week-hill)"/><stop offset="1" stop-color="${INK}"/></linearGradient>
      <clipPath id="did${days[0].date}">${solid}</clipPath></defs>
    <path d="M0 96C35 96 70 116 112 102C160 84 190 112 232 90C280 68 340 96 390 96V194H0Z" fill="var(--far)" opacity=".55"/>
    <path d="${hills}V${B + 4}H0Z" fill="url(#hill)"/><rect y="${B - 6}" width="390" height="30" fill="${INK}"/>
    <path d="${line('min')}" class="dots"/>
    ${solid ? `<path d="${hills}" class="did" clip-path="url(#did${days[0].date})"/>` : ''}
    ${days.map(marker).join('')}
    ${days.map((d, i) => `<text x="${(i + 0.5) * s}" y="${B + 13}" class="wd ${d.date === t ? 'on' : ''}">${fmt(d.date, { weekday: 'short' })}</text>`).join('')}</svg>`;
}

// A workout's bar in the week list: the outline is the plan, the filled part is what was done.
function bar(w, r, top) {
  const ps = r ? r.pieces : parts(w).map((p) => ({ ...p, plan: p.min, act: 0 }));
  return `<span class="bar" style="width:${(w.duration_min / top) * 100}%">${ps.filter((p) => p.plan > 0).map((p) =>
    `<i style="flex:${p.plan} 0 0;--c:${COLORS[p.sport]}"><i style="width:${Math.min(p.act / p.plan, 1) * 100}%"></i></i>`).join('')}</span>`;
}
function note(r) {
  if (!r || r.status === 'todo') return '';
  if (r.status === 'missed') return '<span class="warn">Missed</span>';
  if (r.status === 'nodata') return '<span>No data</span>';
  const p = [...r.pieces].filter((x) => x.hr).sort((a, b) => b.over - a.over)[0]; // for a brick, the part that was furthest over
  if (!p) return '';
  const which = r.pieces.length > 1 ? `${SPORTS[p.sport]} HR` : 'HR';
  return p.over ? `<span class="warn">${which} ${p.hr}, ${p.over} over</span>` : `<span>${which} ${p.hr}${p.cap ? ', on target' : ''}</span>`;
}

function weekView() {
  const sun = weekStart(focus);
  const map = byDate();
  const t = today();
  let days = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(sun, i);
    const items = map.get(date) ?? [];
    const min = minutes(items), status = dayStatus(items);
    const did = resultsOf(items).flatMap((r) => r.pieces).map((p) => ({ sport: p.sport, min: p.act }));
    return { date, items, min, status, did, shown: status === 'done' ? actual(items) : status === 'missed' ? 0 : min, parts: dayParts(items), extra: extraLine(date) };
  });
  // Sunday is always off: show it only when something is planned or was done.
  if (!days[0].parts.length && !days[0].extra) days = days.slice(1);
  const top = Math.max(100, ...days.flatMap((d) => d.items.map((w) => w.duration_min || 0)));
  const row = (d) => {
    const lines = d.items.length ? d.items.map((w) => {
      const ps = parts(w), r = results().byId.get(w.id);
      const time = r && r.status !== 'todo' && r.status !== 'nodata' ? ofPlan(r.act, r.plan, (x) => `<b>${x}</b>`) : `${w.intensity === 'hard' ? 'Hard, ' : ''}${dur(w.duration_min)}`;
      return `<span class="w"><span class="wt">${icons(ps)}<span class="t">${esc(w.title || 'Rest day')}</span><span class="d">${time}</span></span>
        ${w.duration_min ? `<span class="bt">${bar(w, r, top)}${note(r)}</span>` : ''}</span>`;
    }).join('') : '<span class="w muted">Nothing planned</span>';
    return `<button class="row" data-act="day" data-d="${d.date}">
      <span class="dl">${fmt(d.date, { weekday: 'short' })}<b class="${d.date === t ? 'on' : ''}">${parse(d.date).getDate()}</b></span><span class="ws">${lines}${d.extra ? `<span class="extra">${d.extra}</span>` : ''}</span></button>`;
  };
  const last = days[days.length - 1].date;
  const label = `${fmt(days[0].date, { month: 'short', day: 'numeric' })} – ${fmt(last, { month: 'short', day: 'numeric' })}`;
  const back = sun === weekStart(t) ? '' : `<button class="link" data-act="go" data-to="${t}">This week</button>`;
  const f = focusFor(sun);
  const total = days.reduce((a, d) => a + d.min, 0);
  const wk = weekOf(sun, map);
  const sums = wk.started ? `${hours(wk.act).replace(' h', '')} of ${hours(wk.plan)}` : hours(total);
  // Once the week is under way its score leads, and the cue keeps the line below.
  const line = wk.started ? `<div class="focus score"><h2>${wk.score == null ? 'Not scored yet' : `${wk.over ? 'Score' : 'Score so far'} ${wk.score}`}</h2><span>${sums}</span></div>` : '';
  const right = wk.started ? '' : `<span>${sums}</span>`;
  return header('Week') + '<div class="pane">' + nav(label, addDays(sun, -7), addDays(sun, 7), back)
    + trail(days, t)
    + line
    + (f?.details
      ? `<details class="focus"><summary><h2>${esc(f.cue)}</h2>${right}</summary><div class="details">${md(f.details)}</div></details>`
      : f || !line ? `<div class="focus"><h2>${f ? esc(f.cue) : 'Planned'}</h2>${right}</div>` : '')
    + `<section class="week">${days.map(row).join('')}</section></div>`;
}

// Month columns, in the chart's units (390 wide). styles.css (.cols) lays the blocks out with the same numbers,
// so every point on the climb sits over its week.
const COL_LEFT = 44, COL_RIGHT = 5, COL_GAP = 5;
const colWidth = (n) => (390 - COL_LEFT - COL_RIGHT - COL_GAP * (n - 1)) / n;
const colX = (i, n) => COL_LEFT + colWidth(n) / 2 + i * (colWidth(n) + COL_GAP);

// The weeks a month shows, by their Sunday. As in the week view, Sundays are left out unless something is planned on one;
// then a last week with only its Sunday in this month is left to the next month.
function monthWeeks(f, map) {
  const starts = [];
  for (let d = weekStart(f); d < addMonths(f, 1); d = addDays(d, 7)) starts.push(d);
  const sunday = starts.some((d) => dayParts(map.get(d) ?? []).length);
  if (!sunday && addDays(starts[starts.length - 1], 1) === addMonths(f, 1)) starts.pop();
  return { starts, sunday };
}

// Month climb: one point per week, height = planned hours, always on a scale of 0 to WEEK_MAX hours,
// so a week is just as high in every month. Finished weeks show the hours done, with a filled point and a solid line, and the
// plan dotted over them; weeks to come show the plan. `before` and `after` ({ min, plan, known, n }: hours, and
// how many weeks that month shows) are what the line runs on to past each edge; side by side while swiping,
// two months must meet there (see monthView). The hills behind start and end at one height for the same reason.
const WEEK_MAX = 15; // the plan's weekly limit (CLAUDE.md)
function climb(weeks, before, after) {
  const B = 172, n = weeks.length, c = colWidth(n) / 2;
  const real = weeks.map((w) => w.min).filter(Boolean);
  const lo = Math.min(...real), hi = Math.max(...real);
  const high = (min) => B - 14 - Math.min(min / 60 / WEEK_MAX, 1) * 112;
  const y = weeks.map((w) => high(w.min)), top = weeks.map((w) => Math.min(high(w.min), high(w.plan)));
  const x = (i) => colX(i, n);
  // The neighbors sit where their own month draws them, one page over, so both pages draw the same curve across the edge.
  const from = colX(before.n - 1, before.n) - 390, to = colX(0, after.n) + 390;
  const all = [{ ...before, x: from }, ...weeks.map((w, i) => ({ ...w, x: x(i) })), { ...after, x: to }];
  const line = curve(all.map((w) => [w.x, high(w.min)]), 0.45);
  // One piece per pair of weeks: solid between two finished ones, dotted where it is still the plan.
  const steps = all.slice(1).map((w, i) => {
    const v = all[i], plan = curve([[v.x, high(v.plan)], [w.x, high(w.plan)]], 0.45), did = curve([[v.x, high(v.min)], [w.x, high(w.min)]], 0.45);
    return v.known && w.known ? `<path d="${did}" class="did"/>${v.plan !== v.min || w.plan !== w.min ? `<path d="${plan}" class="dots"/>` : ''}` : `<path d="${did}" class="dots"/>`;
  }).join('');
  const head = (w, i) => `<path d="M${x(i) - c} 200V${B + 8}q0 -12 12 -12H${x(i) + c - 12}q12 0 12 12V200Z" fill="#fff" fill-opacity="${w.now ? 0.2 : 0.08}"/>
    ${w.min ? `<path d="M${x(i)} ${y[i] + 13}V${B - 7}" class="drop"/>` : ''}`;
  return `<svg class="profile" viewBox="0 0 390 200" role="img" aria-label="Planned hours by week">
    <defs><linearGradient id="hm" gradientUnits="userSpaceOnUse" x1="0" y1="50" x2="0" y2="172"><stop offset="0" stop-color="var(--month-hill)"/><stop offset="1" stop-color="#3b377f"/></linearGradient></defs>
    <path d="M0 104C40 104 80 122 140 92C190 66 230 82 270 62C310 44 340 104 390 104V180H0Z" fill="var(--far)" opacity=".45"/>
    <path d="${line}V${B}H${from}Z" fill="url(#hm)"/><rect y="${B - 4}" width="390" height="40" fill="${INK}"/>
    ${weeks.map(head).join('')}
    ${steps}
    ${weeks.map((w, i) => (w.min || w.known ? `<circle cx="${x(i)}" cy="${y[i]}" ${w.known ? 'r="7" fill="#fff"' : `r="6" fill="${INK}" stroke="#fff" stroke-width="2"`}/><text x="${x(i)}" y="${top[i] - 16}" class="min ${w.min === hi && hi > lo ? 'peak' : ''}">${(w.min / 60).toFixed(1)} h</text>` : '')
      + `<text x="${x(i)}" y="${B + 17}" class="wd ${w.now ? 'on' : ''}">${fmt(w.days[0], { month: 'short', day: 'numeric' })}</text>`).join('')}</svg>`;
}

// A calendar block, split top to bottom by time when the day has more than one sport.
function blockColor(ps, faint = false) {
  const COLOR = (sport) => COLORS[sport] + (faint ? '4d' : '');
  const real = ps.filter((p) => p.min > 0);
  if (real.length < 2) return COLOR(ps[0].sport);
  const total = real.reduce((a, p) => a + p.min, 0);
  const gap = Math.min(...real.map((p) => p.min)) / total < 0.25 ? 1.5 : 0; // line above a thin strip only
  let at = 0;
  const stops = real.flatMap((p, i) => {
    const from = at; at += (p.min / total) * 100;
    const end = i < real.length - 1 ? at - gap : 100;
    return [`${COLOR(p.sport)} ${i ? from + gap : 0}%`, `${COLOR(p.sport)} ${end}%`, ...(i < real.length - 1 ? [`${INK} ${end}%`, `${INK} ${at + gap}%`] : [])];
  });
  return `linear-gradient(${stops.join(',')})`;
}

function monthView() {
  const first = parse(focus); first.setDate(1);
  const f = iso(first);
  const map = byDate();
  const t = today();
  const { starts, sunday } = monthWeeks(f, map);
  const weekMin = (start) => Array.from({ length: 7 }, (_, i) => minutes(map.get(addDays(start, i)) ?? [])).reduce((a, b) => a + b, 0);
  // A finished week counts the hours done; any other, the hours planned.
  const weekly = (d) => { const wk = weekOf(d, map), plan = weekMin(d), known = wk.over && wk.score != null; return { plan, known, min: known ? wk.act : plan, score: known ? wk.score : null }; };
  const weeks = starts.map((d) => ({
    ...weekly(d), now: d === weekStart(t), days: Array.from({ length: 7 }, (_, i) => addDays(d, i)).slice(sunday ? 0 : 1),
  }));
  const short = (m) => (m < 60 ? `${m}m` : dur(m));
  const block = (d) => {
    const items = map.get(d) ?? [];
    const min = minutes(items), status = dayStatus(items), did = actual(items);
    const ps = dayParts(items);
    const main = [...ps].sort((a, b) => b.min - a.min)[0];
    const how = { done: `, done ${dur(did)}`, missed: ', missed', nodata: ', no data' }[status] ?? '';
    const label = `${fmt(d, { weekday: 'long', month: 'long', day: 'numeric' })}: ${items.map((w) => w.title).join(', ') || 'nothing planned'}${min ? `, ${dur(min)}` : ''}${how}`;
    const look = !main ? '' : status === 'missed' ? `style="--c:${COLORS[main.sport]}"` : `style="background:${blockColor(ps, status !== 'done')}"`;
    return `<button class="cell ${main ? status ?? '' : 'off'} ${ps.filter((p) => p.min > 0).length > 1 && status !== 'missed' ? 'split' : ''} ${d === t ? 'today' : ''}" aria-label="${esc(label)}" data-act="day" data-d="${d}"
      ${look}><span><b>${parse(d).getDate()}</b>${main ? icon(main.sport) : items.length ? icon('rest') : ''}</span>${min ? `<i>${status === 'missed' ? 'Missed' : short(status === 'done' ? did : min)}</i>` : ''}</button>`;
  };
  const edge = (m, last) => { const w = monthWeeks(m, map).starts; return { ...weekly(w[last ? w.length - 1 : 0]), n: w.length }; };
  const back = f === addMonths(t, 0) ? '' : `<button class="link" data-act="go" data-to="${t}">This month</button>`;
  const begun = starts[0] <= t && weeks.some((w) => w.plan); // months ahead have no scores to show
  const all = overall(map);
  const key = (kind, name) => `<span><i class="${kind}"></i>${name}</span>`;
  return header('Month') + '<div class="pane">' + nav(fmt(f, { month: 'long', year: 'numeric' }), addMonths(f, -1), addMonths(f, 1), back)
    + climb(weeks, edge(addMonths(f, -1), true), edge(addMonths(f, 1), false))
    + `<section class="cols ${weeks.length > 5 ? 'six' : ''}"><div class="names" aria-hidden="true">${weeks[0].days.map((d) => `<span>${fmt(d, { weekday: 'short' })}</span>`).join('')}${begun ? '<span class="foot">Score</span>' : ''}</div>`
    + `${weeks.map((w) => `<div class="col ${w.now ? 'now' : ''}">${w.days.map(block).join('')}${begun ? `<span class="foot">${w.score ?? '–'}</span>` : ''}</div>`).join('')}</section>`
    + `<div class="legend"><b>${all == null ? 'No score yet' : `Overall ${all}`}</b>${key('done', 'Done')}${key('missed', 'Missed')}${key('todo', 'To do')}</div></div>`;
}

function loginView() {
  return `<section class="login">
    <h1>Training</h1>
    <form id="login">
      <input name="email" type="email" autocomplete="username" placeholder="Email" required>
      <input name="password" type="password" autocomplete="current-password" placeholder="Password" required>
      <button type="submit">Sign in</button>
      <p class="err" id="login-err"></p>
    </form></section>`;
}

const viewHTML = () => (view === 'week' ? weekView() : view === 'month' ? monthView() : dayView());

function render() {
  if (swipe) { swipe.stale = true; return; } // redraw when the swipe has settled
  const signedIn = isSignedIn();
  $tabs.hidden = !signedIn;
  $sky.className = signedIn && view !== 'day' ? 'plain' : 'photo';
  paintSky($sky);
  if (!signedIn) {
    if (!document.getElementById('login')) $app.innerHTML = `<div class="wrap">${loginView()}</div>`;
    return;
  }
  // Preserve unsaved note text across re-renders.
  const drafts = new Map([...$app.querySelectorAll('.card[data-id] textarea')].map((t) => [t.closest('.card').dataset.id, t.value]));
  $app.innerHTML = `<div class="wrap">${viewHTML()}</div>`;
  for (const [id, v] of drafts) { const t = $app.querySelector(`.card[data-id="${id}"] textarea`); if (!t) continue; if (t.value !== v) t.closest('details').open = true; t.value = v; }
  $tabButtons.forEach((b, i) => {
    const on = b.dataset.view === view;
    b.classList.toggle('tab-link-active', on);
    b.setAttribute('aria-pressed', on);
    if (on) showTab(i);
  });
}

// ---------------------------------------------------------------- events
function openTab(b) {
  finishSwipe();
  view = b.dataset.view; focus = today();
  render(); $app.scrollTo(0, 0);
}
// Taps, and the tab that a drag ends on (tabbar.js clicks it).
$tabs.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-view]');
  if (b) openTab(b);
});

$app.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  if (b.matches('.nav > button')) { flip(b === b.parentElement.firstElementChild ? -1 : 1); return; }
  finishSwipe();
  const id = Number(b.closest('.card')?.dataset.id);
  switch (b.dataset.act) {
    case 'go': focus = b.dataset.to; render(); break;
    case 'day': view = 'day'; focus = b.dataset.d; render(); $app.scrollTo(0, 0); break;
    case 'week': view = 'week'; render(); $app.scrollTo(0, 0); break;
    case 'title': titleTap(); break;
    case 'notes': {
      const v = b.closest('.card').querySelector('textarea').value.trim();
      if (await patchWorkout(id, { athlete_notes: v || null })) toast('Note saved');
      break;
    }
  }
});

$app.addEventListener('submit', async (e) => {
  if (e.target.id !== 'login') return;
  e.preventDefault();
  const f = new FormData(e.target);
  const btn = e.target.querySelector('button');
  btn.disabled = true;
  try {
    await signIn(f.get('email').trim(), f.get('password'));
    view = 'day'; focus = today();
    $app.innerHTML = '';
    render(); sync(); freshen();
  } catch (err) {
    document.getElementById('login-err').textContent = navigator.onLine ? err.message : 'You are offline.';
  } finally {
    btn.disabled = false;
  }
});

// The sky sits behind the scroller (so it reaches under the status bar) and moves with it.
// While pulling to refresh it stretches from the top, so its lower edge follows the page.
let pull = 0;
function moveSky() {
  $sky.style.transform = pull > 0 ? `scale(${1 + pull / ($sky.offsetHeight || 1)})` : `translateY(${-Math.max($app.scrollTop, 0)}px)`;
}
$app.addEventListener('scroll', moveSky, { passive: true });

// Re-check "today" and refresh when the app comes back to the foreground.
let lastDay = today();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (lastDay !== today()) { if (view === 'day' && focus === lastDay) focus = today(); lastDay = today(); }
  render();
  sync(); freshen();
});

// Touch gestures: horizontal swipe = previous/next day, week or month;
// pull down at the top = refresh (iOS standalone PWAs have neither built in).
const PTR_TRIGGER = 48, PTR_HOLD = 52, SWIPE_TRIGGER = 0.28; // the last is a share of the page's width
// The Timpanogos ridge: drawn by the pull, lit from left to right while syncing.
const RIDGE = 'M2 24 14 15 18 17 30 8 35 11 43 4 49 9 55 6 64 13 70 12 82 24';
const $ptr = Object.assign(document.createElement('div'), { id: 'ptr',
  innerHTML: `<svg viewBox="0 0 84 28" aria-hidden="true"><path pathLength="1" d="${RIDGE}"/><path class="glow" pathLength="1" d="${RIDGE}"/></svg>` });
$app.before($ptr);

// The page moves down by px. Set on #app, so it survives a re-render.
function setPull(px) {
  pull = px;
  $app.style.setProperty('--pull', `${px}px`);
  $ptr.style.setProperty('--pull', `${px}px`);
  $ptr.style.setProperty('--drawn', Math.min(px / PTR_TRIGGER, 1));
  moveSky();
}

async function refresh() {
  document.body.classList.add('settle');
  $ptr.classList.add('busy');
  setPull(PTR_HOLD);
  // Usually 2 to 4 seconds. If it takes longer, let go of the page and add the workouts when they come.
  const late = await Promise.race([fetchNew().then(() => false), pause(7000).then(() => true)]);
  await Promise.all([sync(true), pause(late ? 0 : 300)]);
  if (late) freshen();
  $app.getBoundingClientRect(); // start the slide back from the re-rendered page
  setPull(0);
  $ptr.classList.remove('busy');
}
let g = null; // { x, y, mode: null | 'h' | 'v', dx, dy, from, trail, atTop }

function step(dir) {
  if (view === 'week') focus = addDays(weekStart(focus), 7 * dir);
  else if (view === 'month') focus = addMonths(focus, dir);
  else focus = addDays(focus, dir);
}

// The page beside the current one follows the finger, then one spring settles both. Every frame draws all of it from
// swipe.x (px, negative = towards the next page), so nothing can drift apart.
let swipe = null; // { x, speed, to, W, pane, title, sides: { [-1 | 1]: { pane, title } }, raf, last, stale }

function startSwipe(x = 0) {
  const pane = $app.querySelector('.pane');
  swipe = { x, speed: 0, to: 0, W: pane.offsetWidth, pane, title: $app.querySelector('.top h1'), sides: {}, raf: 0, last: 0, stale: false };
}

// Builds the page before (-1) or after (1) the current one, off to its side.
function side(dir) {
  if (swipe.sides[dir]) return swipe.sides[dir];
  const at = focus;
  step(dir);
  const t = document.createElement('template');
  t.innerHTML = viewHTML();
  focus = at;
  const pane = t.content.querySelector('.pane'), h = t.content.querySelector('.top h1');
  pane.classList.add('beside');
  pane.setAttribute('aria-hidden', 'true');
  pane.style.top = `${swipe.pane.offsetTop}px`;
  swipe.pane.after(pane);
  let title = null;
  if (h.textContent !== swipe.title.textContent) {
    title = h;
    title.removeAttribute('data-act');
    title.setAttribute('aria-hidden', 'true');
    swipe.title.after(title);
  }
  return (swipe.sides[dir] = { pane, title });
}

function drawSwipe() {
  const { W, pane, title, sides } = swipe;
  const x = Math.round(swipe.x * devicePixelRatio) / devicePixelRatio; // whole pixels: no hairline between the pages
  const dir = x < 0 ? 1 : -1, p = Math.min(Math.abs(x) / W, 1);
  if (x) side(dir);
  pane.style.transform = `translate3d(${x}px,0,0)`;
  // The top row stays put: the date and the title fade from one page's to the other's.
  const out = Math.max(1 - p * 2, 0), into = Math.max(p * 2 - 1, 0);
  const row = (el, px, o) => { const n = el.querySelector('.nav'); n.style.transform = `translateX(${-px}px)`; n.querySelector('.label').style.opacity = o; };
  row(pane, x, out);
  for (const d of [-1, 1]) {
    if (!sides[d]) continue;
    const at = x + d * W, o = d === dir ? into : 0;
    sides[d].pane.style.transform = `translate3d(${at}px,0,0)`;
    row(sides[d].pane, at, o);
    if (sides[d].title) sides[d].title.style.opacity = o;
  }
  title.style.opacity = sides[dir]?.title ? out : 1;
}

function settle(to, speed = swipe.speed) {
  Object.assign(swipe, { to, speed, last: performance.now() });
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { finishSwipe(); return; }
  const frame = (now) => {
    const s = swipe, dt = Math.min(now - s.last, 24) / 6000, w = 17;
    s.last = now;
    for (let i = 0; i < 6; i++) { s.speed += ((s.to - s.x) * w * w - s.speed * 2 * w) * dt; s.x += s.speed * dt; }
    if (Math.abs(s.to - s.x) < 0.5 && Math.abs(s.speed) < 20) { finishSwipe(); return; }
    drawSwipe();
    s.raf = requestAnimationFrame(frame);
  };
  cancelAnimationFrame(swipe.raf);
  swipe.raf = requestAnimationFrame(frame);
}

// Ends the swipe where it was heading. Returns how far the page on screen still was from its place.
function finishSwipe() {
  if (!swipe) return 0;
  const { x, to, raf, stale, pane, title, sides } = swipe;
  cancelAnimationFrame(raf);
  swipe = null;
  if (to) step(to < 0 ? 1 : -1);
  if (to || stale) render();
  else {
    for (const s of Object.values(sides)) { s.pane.remove(); s.title?.remove(); }
    pane.style.transform = ''; title.style.opacity = '';
    pane.querySelector('.nav').style.transform = ''; pane.querySelector('.nav .label').style.opacity = '';
  }
  return x - to;
}

// The arrows: the same move without a finger.
function flip(dir) {
  const left = finishSwipe();
  startSwipe(left);
  settle(-dir * swipe.W, 0);
}

$app.addEventListener('touchstart', (e) => {
  if (!isSignedIn() || e.touches.length > 1 || $ptr.classList.contains('busy') || e.target.closest('textarea, input')) { g = null; return; }
  const t = e.touches[0];
  if (swipe && !e.target.closest('.nav > button')) {
    // Swiping again before the last one settled: count that one, and carry on from where the page is.
    const left = finishSwipe();
    if (!e.target.isConnected) { // redrawn: this touch now only reports to its old element
      e.target.addEventListener('touchmove', moveGesture, { passive: false });
      e.target.addEventListener('touchend', () => endGesture());
      e.target.addEventListener('touchcancel', () => endGesture(true));
    }
    startSwipe(left);
    settle(0);
  }
  g = { x: t.clientX, y: t.clientY, mode: null, dx: 0, dy: 0, from: 0, trail: [], atTop: $app.scrollTop <= 0 && !syncing };
}, { passive: true });

function moveGesture(e) {
  if (!g) return;
  const t = e.touches[0];
  g.dx = t.clientX - g.x; g.dy = t.clientY - g.y;
  if (!g.mode && Math.hypot(g.dx, g.dy) > 10) {
    g.mode = Math.abs(g.dx) > Math.abs(g.dy) ? 'h' : 'v';
    if (g.mode === 'h') {
      if (!swipe) startSwipe();
      cancelAnimationFrame(swipe.raf);
      g.from = swipe.x - g.dx; // no jump when the swipe is recognized
    }
  }
  if (g.mode === 'h') {
    if (e.cancelable) e.preventDefault(); // keep the page from scrolling while swiping sideways
    const now = performance.now();
    g.trail = [...g.trail.filter((p) => now - p.t < 90), { t: now, x: t.clientX }];
    swipe.x = Math.min(Math.max(g.from + g.dx, -swipe.W), swipe.W);
    cancelAnimationFrame(swipe.raf);
    swipe.raf = requestAnimationFrame(drawSwipe);
  } else if (g.atTop && (g.mode === 'v' ? g.dy > 0 || pull > 0 : g.dy > Math.abs(g.dx))) {
    if (e.cancelable) e.preventDefault(); // no native rubber band on top of ours
    if (g.mode !== 'v') return;
    document.body.classList.remove('settle');
    setPull(110 * (1 - Math.exp(-Math.max(g.dy - 10, 0) / 160))); // gets heavier the further you pull
    $ptr.classList.toggle('ready', pull >= PTR_TRIGGER);
  }
}
$app.addEventListener('touchmove', moveGesture, { passive: false });

function endGesture(cancelled = false) {
  if (!g) return;
  const { mode, trail, dx } = g;
  g = null;
  if (mode === 'h') {
    const a = trail[0], b = trail[trail.length - 1], now = performance.now();
    const speed = !cancelled && b.t - a.t > 8 && now - b.t < 60 ? ((b.x - a.x) / (b.t - a.t)) * 1000 : 0; // px/s; 0 if the finger rested
    // Turn the page after a long enough drag or any quick flick, unless the finger was heading back.
    // Judged by the finger, not by where the page is: it may still be arriving from the swipe before.
    const dir = Math.sign(dx), along = speed * dir;
    const turn = !cancelled && along > -200 && (along > 300 || Math.abs(dx) > swipe.W * SWIPE_TRIGGER);
    settle(turn ? dir * swipe.W : 0, speed);
  } else if (pull > 0) {
    $ptr.classList.remove('ready');
    if (pull >= PTR_TRIGGER && !cancelled) return void refresh();
    document.body.classList.add('settle');
    setPull(0);
  }
}
$app.addEventListener('touchend', () => endGesture());
$app.addEventListener('touchcancel', () => endGesture(true));

window.addEventListener('online', () => { render(); sync(); });
window.addEventListener('offline', () => { syncError = 'Offline'; render(); });

// Hidden actions on the page title: tap 3 times to sign out, 4 times for the recovery Shortcut's key, 5 times for viewport diagnostics.
// The count ends after a short pause, so the sign-out dialog doesn't cut off a 5-tap.
const TAP_PAUSE = 450;
let titleTaps = 0, titleTimer;
function titleTap() {
  clearTimeout(titleTimer);
  titleTaps += 1;
  if (titleTaps === 5) { titleTaps = 0; showDiagnostics(); return; }
  titleTimer = setTimeout(() => {
    const n = titleTaps;
    titleTaps = 0;
    if (n === 3) confirmSignOut();
    if (n === 4 && isSignedIn()) showShortcutKey();
  }, TAP_PAUSE);
}

// What the iPhone Shortcut needs to send recovery data (supabase/functions/recovery). The key is shown only here, once.
function showShortcutKey() {
  document.getElementById('keys')?.remove();
  const box = Object.assign(document.createElement('dialog'), { id: 'keys', innerHTML: `<h2>Recovery Shortcut</h2>
    <p>Paste these two into the Shortcut. Making a new key turns off the old one.</p>
    <button data-k="url">Copy address</button><button data-k="key">Make a new key</button><button data-k="close" class="plain">Close</button>` });
  let key = null;
  box.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const copy = (text) => navigator.clipboard.writeText(text).then(() => { b.textContent = 'Copied'; }, () => { b.textContent = "Couldn't copy. Try again"; });
    if (b.dataset.k === 'close') { box.close(); return; }
    if (b.dataset.k === 'url') { copy(`${SUPABASE_URL}/functions/v1/recovery`); return; }
    if (key) { copy(key); return; } // a second tap, because iOS only copies straight from one
    b.disabled = true;
    key = await rest('rpc/new_recovery_key', { method: 'POST', body: '{}' }).catch(() => null);
    b.disabled = false;
    b.textContent = key ? 'Copy key' : "Couldn't make a key. Try again";
  });
  box.addEventListener('close', () => box.remove());
  document.body.append(box);
  box.showModal();
}

async function confirmSignOut() {
  if (!isSignedIn() || !confirm('Sign out?')) return;
  await signOut();
  data = null; localStorage.removeItem(CACHE_KEY); render();
}

function showDiagnostics() {
  const probe = (css) => {
    const el = Object.assign(document.createElement('div'), { style: `position:fixed;left:0;top:0;width:1px;visibility:hidden;${css}` });
    document.body.append(el);
    const r = el.getBoundingClientRect();
    el.remove();
    return Math.round(r.height * 10) / 10;
  };
  const safe = (side) => probe(`height:env(safe-area-inset-${side})`);
  const rect = (el) => { const r = el.getBoundingClientRect(); return `${Math.round(r.top)}→${Math.round(r.bottom)}`; };
  const rows = {
    standalone: `${navigator.standalone} / ${matchMedia('(display-mode: standalone)').matches}`,
    screen: `${screen.width}×${screen.height} @${devicePixelRatio}x`,
    inner: `${innerWidth}×${innerHeight}`,
    clientH: document.documentElement.clientHeight,
    visualVP: visualViewport ? `${Math.round(visualViewport.height)} (top ${Math.round(visualViewport.offsetTop)})` : 'n/a',
    '100vh / dvh / lvh / svh': [probe('height:100vh'), probe('height:100dvh'), probe('height:100lvh'), probe('height:100svh')].join(' / '),
    'safe top / bottom': `${safe('top')} / ${safe('bottom')}`,
    'body / app / tabs': `${rect(document.body)} | ${rect($app)} | ${rect($tabs)}`,
    ua: navigator.userAgent.match(/OS [\d_]+/)?.[0] ?? '',
  };
  alert(Object.entries(rows).map(([k, v]) => `${k}: ${v}`).join('\n'));
}

// iOS standalone bug: layout viewport shorter than the screen (see styles.css).
function checkViewport() {
  const portrait = innerHeight > innerWidth;
  const screenH = portrait ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height);
  const short = navigator.standalone === true && screenH - innerHeight > 20;
  const el = Object.assign(document.createElement('div'), { style: 'position:fixed;visibility:hidden;height:env(safe-area-inset-top)' });
  document.body.append(el);
  const under = el.getBoundingClientRect().height > 0; // the page starts behind the status bar, not below it
  el.remove();
  document.documentElement.classList.toggle('short-vp', short && under);
  document.documentElement.classList.toggle('below-bar', short && !under);
}
checkViewport();
addEventListener('resize', checkViewport);

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js');

render();
sync(); freshen();
setInterval(() => { if (document.visibilityState === 'visible') paintSky($sky); }, 60e3); // the sky moves on while the app stays open
