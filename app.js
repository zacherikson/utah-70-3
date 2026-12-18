import { isSignedIn, signIn, signOut, rest, SignedOut } from './api.js';
import { ICONS } from './icons.js';

// ---------------------------------------------------------------- dates (phone-local)
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const addMonths = (s, n) => { const d = parse(s); return iso(new Date(d.getFullYear(), d.getMonth() + n, 1)); };
const today = () => iso(new Date());
const mondayOf = (s) => { const d = parse(s); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return iso(d); };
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
let data = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); // { workouts, settings, syncedAt }
let view = 'day';
let focus = today();
let syncing = false;
let syncError = null;
let toastTimer;

const $app = document.getElementById('app');
const $tabs = document.getElementById('tabs');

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

function toast(msg) {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.append(el); }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2500);
}

// Absolute time of last sync: "3:05 PM" today, else "Dec 16".
function stamp(ts) {
  const d = new Date(ts);
  return iso(d) === today()
    ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

// ---------------------------------------------------------------- sync
async function sync(manual = false) {
  if (syncing || !isSignedIn()) return;
  syncing = true; syncError = null; render();
  try {
    const [workouts, settings] = await Promise.all([
      rest('workouts?select=*&order=date.asc,sort_order.asc,id.asc'),
      rest('settings?select=race_name,race_date'),
    ]);
    data = { workouts, settings: settings[0] ?? null, syncedAt: Date.now() };
    localStorage.setItem(CACHE_KEY, JSON.stringify(data));
    if (manual) toast(`Up to date · ${workouts.length} workout${workouts.length === 1 ? '' : 's'}`);
  } catch (e) {
    if (e instanceof SignedOut) { data = null; localStorage.removeItem(CACHE_KEY); }
    else syncError = navigator.onLine ? 'Sync failed' : 'Offline';
    if (manual && syncError) toast(syncError);
  } finally {
    syncing = false; render();
  }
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
  let countdown = '';
  if (s) {
    const n = dayDiff(today(), s.race_date);
    const label = n > 1 ? `<b>${n}</b> days to ${esc(s.race_name)}` : n === 1 ? `Tomorrow: ${esc(s.race_name)}`
      : n === 0 ? `Race day: ${esc(s.race_name)}` : `${esc(s.race_name)} done`;
    countdown = `<div class="countdown">${label}<span>${fmt(s.race_date, { month: 'short', day: 'numeric', year: 'numeric' })}</span></div>`;
  }
  const status = syncing ? 'Updating…'
    : syncError ? `${ICONS.refresh} ${syncError}${data?.syncedAt ? ` · ${stamp(data.syncedAt)}` : ''}`
    : data?.syncedAt ? `${ICONS.refresh} Updated ${stamp(data.syncedAt)}` : `${ICONS.refresh} Refresh`;
  return `<header class="top">
    <div class="row"><h1 data-act="diag">${title}</h1><button class="sync ${syncError ? 'warn' : ''}" data-act="sync">${status}</button></div>
    ${countdown}</header>`;
}

function nav(label, prev, next, extra = '') {
  return `<div class="nav">
    <button data-act="go" data-to="${prev}" aria-label="Previous">‹</button>
    <div class="label">${label}${extra}</div>
    <button data-act="go" data-to="${next}" aria-label="Next">›</button></div>`;
}

function card(w) {
  const name = SPORTS[w.sport] ?? w.sport;
  const editable = navigator.onLine;
  if (w.sport === 'rest') {
    return `<article class="card rest"><div class="meta"><span>${icon('rest')} ${esc(w.title || 'Rest day')}</span></div>
      ${w.details ? `<div class="details">${md(w.details)}</div>` : ''}</article>`;
  }
  return `<article class="card s-${w.sport} st-${w.status}" data-id="${w.id}">
    <div class="meta"><span>${icon(w.sport)} ${name}</span>
      ${w.intensity ? `<span class="badge i-${w.intensity}">${w.intensity}</span>` : ''}
      <span class="dur">${dur(w.duration_min)}</span></div>
    <h2>${esc(w.title)}</h2>
    ${w.targets ? `<div class="targets">${md(w.targets)}</div>` : ''}
    ${w.details ? `<div class="details">${md(w.details)}</div>` : ''}
    <div class="actions">
      <button data-act="status" data-v="done" class="${w.status === 'done' ? 'on done' : ''}" ${editable ? '' : 'disabled'}>${ICONS.done} Done</button>
      <button data-act="status" data-v="skipped" class="${w.status === 'skipped' ? 'on skipped' : ''}" ${editable ? '' : 'disabled'}>${ICONS.skip} Skip</button>
    </div>
    <details class="notes" ${w.athlete_notes ? 'open' : ''}><summary>Notes</summary>
      <textarea rows="3" placeholder="How did it go?" ${editable ? '' : 'disabled'}>${esc(w.athlete_notes)}</textarea>
      <button data-act="notes" ${editable ? '' : 'disabled'}>Save note</button>
    </details></article>`;
}

function dayView() {
  const t = today();
  const items = byDate().get(focus) ?? [];
  const isToday = focus === t;
  const title = isToday ? 'Today' : fmt(focus, { weekday: 'long' });
  const label = fmt(focus, { weekday: 'short', month: 'short', day: 'numeric' });
  const back = isToday ? '' : `<button class="link" data-act="go" data-to="${t}">Today</button>`;
  const total = items.reduce((a, w) => a + (w.duration_min || 0), 0);
  const body = items.length
    ? items.map(card).join('') + (items.length > 1 && total ? `<p class="muted center">Total ${dur(total)}</p>` : '')
    : `<div class="empty">Nothing planned.</div>`;
  // Next planned day after today (tomorrow, or later if the next days are empty).
  let next = '';
  if (isToday) {
    const map = byDate();
    const nd = [...map.keys()].filter((d) => d > t).sort()[0];
    const tmr = addDays(t, 1);
    if (nd) {
      const lbl = nd === tmr ? 'Tmrw' : dayDiff(t, nd) < 7 ? fmt(nd, { weekday: 'short' }) : fmt(nd, { month: 'short' });
      next = `<p class="next-label">Next up${nd === tmr ? '' : ` · ${fmt(nd, { weekday: 'long', month: 'short', day: 'numeric' })}`}</p>
        <button class="day next" data-act="day" data-d="${nd}">
        <div class="dl"><span>${lbl}</span><b>${parse(nd).getDate()}</b></div>
        <div class="dc">${map.get(nd).map(chip).join('')}</div></button>`;
    } else {
      next = `<p class="next-label">Nothing planned after today.</p>`;
    }
  }
  return header(title) + `<div class="pane">${nav(label, addDays(focus, -1), addDays(focus, 1), back)}<section class="cards">${body}${next}</section></div>`;
}

function chip(w) {
    return `<div class="chip s-${w.sport} st-${w.status}">${icon(w.sport)}<span class="t">${esc(w.title)}</span>
    <span class="d">${w.sport === 'rest' ? '' : dur(w.duration_min)}</span>${w.status === 'done' ? `<span class="ok">${ICONS.done}</span>` : w.status === 'skipped' ? `<span class="sk">${ICONS.skip}</span>` : ''}</div>`;
}

function weekView() {
  const mon = mondayOf(focus);
  const map = byDate();
  const t = today();
  let planned = 0, done = 0, hard = 0;
  const rows = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(mon, i);
    const items = map.get(d) ?? [];
    for (const w of items) {
      planned += w.duration_min || 0;
      if (w.status === 'done') done += w.duration_min || 0;
      if (w.intensity === 'hard' || w.intensity === 'race') hard++;
    }
    rows.push(`<button class="day ${d === t ? 'today' : ''}" data-act="day" data-d="${d}">
      <div class="dl"><span>${fmt(d, { weekday: 'short' })}</span><b>${parse(d).getDate()}</b></div>
      <div class="dc">${items.length ? items.map(chip).join('') : '<span class="muted">—</span>'}</div></button>`);
  }
  const label = `${fmt(mon, { month: 'short', day: 'numeric' })} – ${fmt(addDays(mon, 6), { month: 'short', day: 'numeric' })}`;
  const back = mon === mondayOf(t) ? '' : `<button class="link" data-act="go" data-to="${t}">This week</button>`;
  return header('Week') + '<div class="pane">' + nav(label, addDays(mon, -7), addDays(mon, 7), back)
    + `<div class="summary"><span>Planned <b>${hours(planned)}</b></span><span>Done <b>${hours(done)}</b></span><span>Hard <b>${hard}</b></span></div>`
    + `<section class="week">${rows.join('')}</section></div>`;
}

function monthView() {
  const first = parse(focus); first.setDate(1);
  const f = iso(first);
  const start = mondayOf(f);
  const map = byDate();
  const t = today();
  const month = first.getMonth();
  const cells = [];
  let d = start;
  do {
    for (let i = 0; i < 7; i++, d = addDays(d, 1)) {
      const items = map.get(d) ?? [];
      const mins = items.reduce((a, w) => a + (w.duration_min || 0), 0);
      const out = parse(d).getMonth() !== month;
      cells.push(`<button class="cell ${out ? 'out' : ''} ${d === t ? 'today' : ''}" data-act="day" data-d="${d}">
        <span class="n">${parse(d).getDate()}</span>
        <span class="dots">${items.map((w) => `<i class="s-${w.sport} st-${w.status}"></i>`).join('')}</span>
        ${mins ? `<span class="h">${hours(mins).replace(' h', 'h')}</span>` : ''}</button>`);
    }
  } while (parse(d).getMonth() === month);
  const back = f === addMonths(t, 0) ? '' : `<button class="link" data-act="go" data-to="${t}">This month</button>`;
  return header('Month') + '<div class="pane">' + nav(fmt(f, { month: 'long', year: 'numeric' }), addMonths(f, -1), addMonths(f, 1), back)
    + `<div class="grid head">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((x) => `<span>${x}</span>`).join('')}</div>`
    + `<section class="grid">${cells.join('')}</section></div>`
    + `<div class="legend">${Object.entries(SPORTS).map(([k, n]) => `<span class="s-${k}">${icon(k)}${n}</span>`).join('')}</div>`
    + `<div class="center"><button class="link" data-act="signout">Sign out</button></div>`;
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

function render() {
  const signedIn = isSignedIn();
  $tabs.hidden = !signedIn;
  if (!signedIn) {
    if (!document.getElementById('login')) $app.innerHTML = `<div class="wrap">${loginView()}</div>`;
    return;
  }
  // Preserve unsaved note text across re-renders.
  const drafts = new Map([...$app.querySelectorAll('.card[data-id] textarea')].map((t) => [t.closest('.card').dataset.id, t.value]));
  $app.innerHTML = `<div class="wrap">${view === 'week' ? weekView() : view === 'month' ? monthView() : dayView()}</div>`;
  for (const [id, v] of drafts) { const t = $app.querySelector(`.card[data-id="${id}"] textarea`); if (t) t.value = v; }
  for (const b of $tabs.querySelectorAll('button')) b.classList.toggle('on', b.dataset.view === view);
}

// ---------------------------------------------------------------- events
$tabs.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-view]');
  if (!b) return;
  view = b.dataset.view; focus = today();
  render(); $app.scrollTo(0, 0);
});

$app.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const id = Number(b.closest('.card')?.dataset.id);
  switch (b.dataset.act) {
    case 'go': focus = b.dataset.to; render(); break;
    case 'day': view = 'day'; focus = b.dataset.d; render(); $app.scrollTo(0, 0); break;
    case 'sync': sync(true); break;
    case 'diag': diagTap(); break;
    case 'status': {
      const w = data.workouts.find((x) => x.id === id);
      patchWorkout(id, { status: w.status === b.dataset.v ? 'planned' : b.dataset.v });
      break;
    }
    case 'notes': {
      const v = b.closest('.card').querySelector('textarea').value.trim();
      if (await patchWorkout(id, { athlete_notes: v || null })) toast('Note saved');
      break;
    }
    case 'signout':
      if (confirm('Sign out?')) { await signOut(); data = null; localStorage.removeItem(CACHE_KEY); render(); }
      break;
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
    render(); sync();
  } catch (err) {
    document.getElementById('login-err').textContent = navigator.onLine ? err.message : 'You are offline.';
  } finally {
    btn.disabled = false;
  }
});

// Re-check "today" and refresh when the app comes back to the foreground.
let lastDay = today();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (lastDay !== today()) { if (view === 'day' && focus === lastDay) focus = today(); lastDay = today(); }
  render();
  sync();
});

// Touch gestures: horizontal swipe = previous/next day, week or month;
// pull down at the top = refresh (iOS standalone PWAs have neither built in).
const PTR_TRIGGER = 70, SWIPE_TRIGGER = 60;
const $ptr = Object.assign(document.createElement('div'), { id: 'ptr' });
document.body.prepend($ptr);
let g = null; // { x, y, t, mode: null | 'h' | 'v', dx, dy, atTop }

function step(dir) {
  if (view === 'week') focus = addDays(mondayOf(focus), 7 * dir);
  else if (view === 'month') focus = addMonths(focus, dir);
  else focus = addDays(focus, dir);
}

function slide(dir) {
  const pane = $app.querySelector('.pane');
  pane.style.transition = 'transform .16s ease-in';
  pane.style.transform = `translateX(${-dir * 100}%)`;
  setTimeout(() => {
    step(dir); render(); $app.scrollTo(0, 0);
    const next = $app.querySelector('.pane');
    next.style.transform = `translateX(${dir * 100}%)`;
    next.getBoundingClientRect(); // force layout so the slide-in animates
    next.style.transition = 'transform .18s ease-out';
    next.style.transform = '';
  }, 160);
}

$app.addEventListener('touchstart', (e) => {
  if (!isSignedIn() || e.touches.length > 1 || e.target.closest('textarea, input')) { g = null; return; }
  const t = e.touches[0];
  g = { x: t.clientX, y: t.clientY, t: Date.now(), mode: null, dx: 0, dy: 0, atTop: $app.scrollTop <= 0 && !syncing };
}, { passive: true });

$app.addEventListener('touchmove', (e) => {
  if (!g) return;
  const t = e.touches[0];
  g.dx = t.clientX - g.x; g.dy = t.clientY - g.y;
  if (!g.mode && Math.hypot(g.dx, g.dy) > 10) g.mode = Math.abs(g.dx) > Math.abs(g.dy) ? 'h' : 'v';
  if (g.mode === 'h') {
    e.preventDefault(); // keep the page from scrolling while swiping sideways
    const pane = $app.querySelector('.pane');
    if (pane) { pane.style.transition = 'none'; pane.style.transform = `translateX(${g.dx}px)`; }
  } else if (g.mode === 'v' && g.atTop && g.dy > 0) {
    const p = Math.min(g.dy / PTR_TRIGGER, 1);
    $ptr.textContent = p >= 1 ? 'Release to refresh' : 'Pull to refresh';
    $ptr.style.opacity = p;
    $ptr.style.transform = `translate(-50%, ${Math.min(g.dy, PTR_TRIGGER) * 0.6}px)`;
  }
}, { passive: false });

function endGesture() {
  if (!g) return;
  const { mode, dx, dy, atTop, t } = g;
  g = null;
  $ptr.style.opacity = 0; $ptr.style.transform = 'translate(-50%, 0)';
  if (mode === 'h') {
    const fast = Math.abs(dx) > 30 && Date.now() - t < 250;
    if (Math.abs(dx) > SWIPE_TRIGGER || fast) return slide(dx < 0 ? 1 : -1);
    const pane = $app.querySelector('.pane');
    if (pane) { pane.style.transition = 'transform .18s ease-out'; pane.style.transform = ''; }
  } else if (mode === 'v' && atTop && dy >= PTR_TRIGGER) {
    sync(true);
  }
}
$app.addEventListener('touchend', endGesture);
$app.addEventListener('touchcancel', endGesture);

window.addEventListener('online', () => { render(); sync(); });
window.addEventListener('offline', () => { syncError = 'Offline'; render(); });

// Hidden viewport diagnostics: tap the page title 5 times.
let diagTaps = [];
function diagTap() {
  const now = Date.now();
  diagTaps = [...diagTaps.filter((t) => now - t < 2000), now];
  if (diagTaps.length < 5) return;
  diagTaps = [];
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
  document.documentElement.classList.toggle('short-vp', navigator.standalone === true && screenH - innerHeight > 20);
}
checkViewport();
addEventListener('resize', checkViewport);

// Tab bar icons.
for (const b of $tabs.querySelectorAll('button')) b.insertAdjacentHTML('afterbegin', ICONS[{ day: 'today', week: 'week', month: 'month' }[b.dataset.view]]);

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js');

render();
sync();
