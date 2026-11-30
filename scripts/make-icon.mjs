// Renders resources/icon.png (512x512): a dark rounded tile with a double chevron in the accent colour.
// Pure Node (zlib PNG encoder) with 4x4 supersampling. Usage: node scripts/make-icon.mjs [#accent]
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const here = path.dirname(fileURLToPath(import.meta.url));
const accent = (process.argv[2] || '#6E8BFF').replace('#', '');
const A = [0, 2, 4].map((i) => parseInt(accent.slice(i, i + 2), 16));
const N = 512;
const SS = 4;

const lerp = (a, b, t) => a + (b - a) * t;
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function inRoundRect(x, y, r) {
  const m = 20, s = N - 2 * m;
  const cx = Math.min(Math.max(x, m + r), m + s - r), cy = Math.min(Math.max(y, m + r), m + s - r);
  return Math.hypot(x - cx, y - cy) <= r;
}
// Two chevrons pointing right.
const chevrons = [
  [[146, 166], [236, 256], [146, 346]],
  [[270, 166], [360, 256], [270, 346]],
];
const W = 30; // half stroke

const px = Buffer.alloc(N * (N * 4 + 1));
for (let y = 0; y < N; y++) {
  px[y * (N * 4 + 1)] = 0; // filter: none
  for (let x = 0; x < N; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < SS; sy++)
      for (let sx = 0; sx < SS; sx++) {
        const fx = x + (sx + 0.5) / SS, fy = y + (sy + 0.5) / SS;
        if (!inRoundRect(fx, fy, 116)) continue;
        // Tile: subtle vertical gradient.
        const t = fy / N;
        let cr = lerp(30, 12, t), cg = lerp(33, 13, t), cb = lerp(42, 17, t);
        let d = Infinity;
        for (const [p0, p1, p2] of chevrons) d = Math.min(d, segDist(fx, fy, ...p0, ...p1), segDist(fx, fy, ...p1, ...p2));
        if (d <= W) {
          // Accent with a soft highlight toward the top-left.
          const h = 1 - Math.min(1, Math.hypot(fx - 150, fy - 150) / 420) * 0.35;
          cr = A[0] * h + 255 * (1 - h) * 0.15; cg = A[1] * h + 255 * (1 - h) * 0.15; cb = A[2] * h + 255 * (1 - h) * 0.15;
        }
        r += cr; g += cg; b += cb; a += 255;
      }
    const n = SS * SS, o = y * (N * 4 + 1) + 1 + x * 4;
    const cov = a / n / 255;
    px[o] = cov ? r / (n * cov) : 0;
    px[o + 1] = cov ? g / (n * cov) : 0;
    px[o + 2] = cov ? b / (n * cov) : 0;
    px[o + 3] = a / n;
  }
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(N, 0);
ihdr.writeUInt32BE(N, 4);
ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(px, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
mkdirSync(path.join(here, '..', 'resources'), { recursive: true });
writeFileSync(path.join(here, '..', 'resources', 'icon.png'), png);
console.log(`icon.png written (${png.length} bytes, accent #${accent})`);
