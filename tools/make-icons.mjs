// Generates icons/*.png (no dependencies): node tools/make-icons.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const BG = [11, 13, 16];
const BARS = [ // swim, bike, run: x0, x1, y0 (fractions of size), color
  [0.20, 0.36, 0.56, [74, 163, 255]],
  [0.42, 0.58, 0.40, [245, 166, 35]],
  [0.64, 0.80, 0.24, [62, 207, 142]],
];
const BOTTOM = 0.78, RADIUS = 0.05, SS = 4; // supersampling

function inRoundRect(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r), cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function render(size, pad = 0) { // pad: shrink artwork for maskable safe zone
  const px = Buffer.alloc(size * size * 3);
  const s = 1 - 2 * pad;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let acc = [0, 0, 0];
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const u = ((x + (sx + 0.5) / SS) / size - pad) / s, v = ((y + (sy + 0.5) / SS) / size - pad) / s;
      const bar = BARS.find(([x0, x1, y0]) => inRoundRect(u, v, x0, y0, x1, BOTTOM, RADIUS));
      const c = bar ? bar[3] : BG;
      acc = acc.map((a, i) => a + c[i]);
    }
    acc.forEach((a, i) => (px[(y * size + x) * 3 + i] = Math.round(a / (SS * SS))));
  }
  return png(size, px);
}

function png(size, rgb) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) rgb.copy(raw, y * (size * 3 + 1) + 1, y * size * 3, (y + 1) * size * 3);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function crc32(buf) {
  let c = ~0;
  for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; }
  return ~c >>> 0;
}

mkdirSync('icons', { recursive: true });
writeFileSync('icons/apple-touch-icon.png', render(180));
writeFileSync('icons/icon-192.png', render(192));
writeFileSync('icons/icon-512.png', render(512));
writeFileSync('icons/icon-maskable-512.png', render(512, 0.1));
console.log('icons written');
