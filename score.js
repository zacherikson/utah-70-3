// Planned vs. actual, and the scores. Pure functions: rows in, results out.
//
// A workout's score (0-100) is 60% time and 40% heart rate:
//   time        done / planned minutes in the planned sport on the planned day, at most 100%
//   heart rate  full at or under the cap in `targets`, minus 10% for every beat the average is over it
// Time alone counts where an average can't judge the effort (intervals, tests, swims by feel) or there is no heart rate.
// A brick is its ride and its run, weighted by planned minutes. A week is its workouts, weighted the same way.
// Workouts that weren't planned count for nothing, for or against.
const PER_BEAT = 0.1;

const VARIED = /\d\s*x\s*\d|all-out|test|last \d+ min/i; // efforts of different kinds in one workout
function capOf(text) {
  if (!text || VARIED.test(text)) return null;
  const m = /HR under (\d+)/i.exec(text) ?? /HR \d+\s*[-–]\s*(\d+)/i.exec(text);
  return m ? Number(m[1]) : null;
}

// The planned pieces of a workout: [{ sport, plan, cap }]. Only a brick has two.
export function pieces(w) {
  const plan = w.duration_min || 0, text = w.targets ?? '';
  const cap = (t) => (w.intensity === 'hard' || w.intensity === 'race' ? null : capOf(t));
  if (w.sport !== 'brick') return [{ sport: w.sport, plan, cap: cap(text) }];
  const run = w.run_min || 0, at = text.search(/\brun HR/i);
  return [{ sport: 'bike', plan: plan - run, cap: cap(at < 0 ? text : text.slice(0, at)) },
    { sport: 'run', plan: run, cap: cap(at < 0 ? '' : text.slice(at)) }];
}

function pieceScore({ plan, act, hr, cap }) {
  if (!act) return 0;
  const time = plan ? Math.min(act / plan, 1) : 1;
  if (!cap || !hr) return 100 * time;
  return 60 * time + 40 * Math.max(0, 1 - PER_BEAT * Math.max(0, hr - cap));
}
const weighted = (rows) => { // [{ score, plan }]
  const total = rows.reduce((a, r) => a + r.plan, 0);
  return total ? Math.round(rows.reduce((a, r) => a + r.score * r.plan, 0) / total) : null;
};

// { byId: Map(workout id -> { status, pieces, plan, act, score }), extras: Map(date -> activities that weren't planned) }
// status: 'done', 'missed', 'todo', or 'nodata' for days before COROS was connected, when nothing recorded proves nothing.
export function compare(workouts, activities, today) {
  const days = new Map();
  for (const a of activities) (days.get(a.date) ?? days.set(a.date, []).get(a.date)).push(a);
  const connected = activities.filter((a) => a.source !== 'ZWIFT').map((a) => a.date).sort()[0] ?? null;
  const races = new Map();
  const byId = new Map(), wanted = new Map(); // wanted: 'date sport' -> planned pieces, in order
  for (const w of workouts) {
    if (w.sport === 'rest' || !w.duration_min) continue;
    const ps = pieces(w).map((p) => ({ ...p, act: 0, hr: null }));
    byId.set(w.id, { date: w.date, pieces: ps, plan: w.duration_min });
    if (w.sport === 'race') { races.set(w.date, ps[0]); continue; } // everything recorded that day is the race
    for (const p of ps) { const k = `${w.date} ${p.sport}`; (wanted.get(k) ?? wanted.set(k, []).get(k)).push(p); }
  }
  const extras = new Map();
  for (const [date, list] of days) {
    const seen = {};
    for (const a of list) {
      const ps = races.has(date) ? [races.get(date)] : wanted.get(`${date} ${a.sport}`);
      if (!ps) { (extras.get(date) ?? extras.set(date, []).get(date)).push(a); continue; }
      // Two runs planned: first recorded = first planned. Anything beyond the plan's count adds to the last one.
      const i = seen[a.sport] = (seen[a.sport] ?? -1) + 1;
      const p = ps[Math.min(i, ps.length - 1)];
      (p.acts ??= []).push(a);
    }
  }
  for (const r of byId.values()) {
    for (const p of r.pieces) {
      const secs = (p.acts ?? []).reduce((t, a) => t + a.moving_sec, 0);
      const hr = (p.acts ?? []).filter((a) => a.avg_hr);
      p.act = Math.round(secs / 60);
      p.hr = hr.length ? Math.round(hr.reduce((t, a) => t + a.avg_hr * a.moving_sec, 0) / hr.reduce((t, a) => t + a.moving_sec, 0)) : null;
      p.over = p.cap && p.hr ? Math.max(0, p.hr - p.cap) : 0;
      delete p.acts;
    }
    r.act = r.pieces.reduce((t, p) => t + p.act, 0);
    r.status = r.act ? 'done' : r.date >= today ? 'todo' : connected && r.date >= connected ? 'missed' : 'nodata';
    r.score = r.status === 'done' ? weighted(r.pieces.map((p) => ({ score: pieceScore(p), plan: p.plan }))) : r.status === 'missed' ? 0 : null;
  }
  return { byId, extras };
}

// One week's results together. `score` covers what is decided so far; null if nothing is, or if a workout has no data.
export function weekResult(results) {
  const decided = results.filter((r) => r.score != null);
  const nodata = results.some((r) => r.status === 'nodata');
  return {
    plan: results.reduce((t, r) => t + r.plan, 0),
    act: results.reduce((t, r) => t + r.act, 0),
    score: nodata ? null : weighted(decided),
    over: results.length > 0 && results.every((r) => r.status !== 'todo'), // every workout is decided
    started: decided.length > 0,
  };
}
