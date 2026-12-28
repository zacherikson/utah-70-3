// The sky follows the sun over Mount Timpanogos: night, dawn, midday, sunset, and back to night.
// #sky holds one layer per look (styles.css); this sets how much of each shows. No network: the sun times are calculated.
const LAT = 40.39, LON = -111.65; // the mountain, so the sky is right wherever the phone is
const RAD = Math.PI / 180;
const sin = (d) => Math.sin(d * RAD), cos = (d) => Math.cos(d * RAD);

// Sunrise and sunset (ms) of the solar day around `now`. Standard sunrise equation, good to a couple of minutes.
export function sunTimes(now) {
  const day = 864e5, J2000 = 10957.5; // days from 1970 to noon on Jan 1, 2000
  const at = Math.round(now / day - J2000 + LON / 360) - LON / 360;
  const M = 357.5291 + 0.98560028 * at;
  const L = M + 1.9148 * sin(M) + 0.02 * sin(2 * M) + 282.9372;
  const noon = at + 0.0053 * sin(M) - 0.0069 * sin(2 * L);
  const tilt = sin(L) * sin(23.44);
  const half = Math.acos((sin(-0.833) - sin(LAT) * tilt) / (cos(LAT) * Math.sqrt(1 - tilt * tilt))) / RAD / 360;
  return { rise: (noon - half + J2000) * day, set: (noon + half + J2000) * day };
}

// Opacity of each layer. They stack in this order over night, so each one fades in on top of the last.
export function skyMix(now) {
  const { rise, set } = sunTimes(now);
  const fade = (from, a, b) => Math.min(Math.max(((now - from) / 6e4 - a) / (b - a), 0), 1); // a to b: minutes from `from`
  const sunset = fade(set, -96, -22);
  const day = sunset < 1; // once sunset covers them, dawn and midday are gone, so sunset fades to night
  return {
    dawn: day ? fade(rise, -80, -20) : 0,
    midday: day ? fade(rise, 25, 100) : 0,
    sunset: day ? sunset : 1 - fade(set, 14, 84),
  };
}

// The hills behind the week and month charts take the light too. Same order as the layers.
const HILLS = {
  '--far': { night: '#34428a', dawn: '#7a719f', midday: '#4279bd', sunset: '#8a5cb0' },
  '--week-hill': { night: '#4c57a6', dawn: '#6e67a8', midday: '#4a66b8', sunset: '#7a5bb8' },
  '--month-hill': { night: '#4c57a6', dawn: '#746cae', midday: '#4f6fc0', sunset: '#8a62c0' },
};
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

let painted = '';
export async function paintSky($sky, now = Date.now()) {
  const mix = skyMix(now);
  // Only what can be seen: the topmost full layer and the ones fading in over it.
  const names = ['night', ...Object.keys(mix)], amount = { night: 1, ...mix };
  const base = names.findLastIndex((k) => amount[k] === 1);
  const show = Object.fromEntries(names.map((k, i) => [k, i < base ? 0 : amount[k]]));
  const key = JSON.stringify(show);
  if (key === painted) return;
  painted = key;
  const apply = (els) => els.forEach((el) => { el.style.opacity = show[el.dataset.sky]; el.hidden = !show[el.dataset.sky]; });
  apply($sky.querySelectorAll('i'));
  for (const [name, c] of Object.entries(HILLS)) {
    const color = Object.keys(mix).reduce((under, k) => rgb(c[k]).map((v, i) => under[i] + (v - under[i]) * mix[k]), rgb(c.night));
    document.documentElement.style.setProperty(name, `rgb(${color.map(Math.round)})`);
  }
  // The photos change once the new ones are ready to draw; until then the old sky stays.
  const photos = $sky.querySelectorAll('img');
  await Promise.all([...photos].filter((el) => show[el.dataset.sky] && !el.src).map((el) => {
    el.src = el.dataset.src;
    return el.decode().catch(() => { el.removeAttribute('src'); painted = ''; }); // offline without a cache: try again next time
  }));
  if (key === painted || !painted) apply(photos);
}
