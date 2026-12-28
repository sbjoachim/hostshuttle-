/**
 * Renders the app icon to PNG at the sizes iOS and Android ask for.
 * Run with: node scripts/make-icons.mjs
 * Pure arithmetic plus zlib, so it needs no image library and gives the same
 * bytes on every machine.
 */

import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { Buffer } from 'node:buffer';

const GREEN = [10, 74, 60];
const WHITE = [255, 255, 255];
const PALE = [203, 220, 213];

/** Shapes in a 64 x 64 design grid, painted back to front. */
const shapes = [
  { kind: 'rrect', x: 0, y: 0, w: 64, h: 64, r: 14, fill: GREEN },
  { kind: 'rrect', x: 13, y: 16, w: 38, h: 26, r: 5, fill: WHITE },
  { kind: 'rrect', x: 17, y: 20, w: 12, h: 9, r: 2, fill: GREEN },
  { kind: 'rrect', x: 33, y: 20, w: 14, h: 9, r: 2, fill: GREEN },
  { kind: 'rrect', x: 17, y: 33, w: 30, h: 3, r: 1.5, fill: PALE },
  { kind: 'circle', cx: 22, cy: 46, r: 5, fill: WHITE },
  { kind: 'circle', cx: 42, cy: 46, r: 5, fill: WHITE },
  { kind: 'circle', cx: 22, cy: 46, r: 2, fill: GREEN },
  { kind: 'circle', cx: 42, cy: 46, r: 2, fill: GREEN },
];

function inside(shape, x, y) {
  if (shape.kind === 'circle') {
    return (x - shape.cx) ** 2 + (y - shape.cy) ** 2 <= shape.r ** 2;
  }
  const { x: sx, y: sy, w, h, r } = shape;
  if (x < sx || y < sy || x > sx + w || y > sy + h) return false;
  const cx = Math.min(Math.max(x, sx + r), sx + w - r);
  const cy = Math.min(Math.max(y, sy + r), sy + h - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r ** 2 + 1e-9;
}

function render(size) {
  const samples = 3;
  const scale = 64 / size;
  const pixels = Buffer.alloc(size * size * 4);

  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const x = (px + (sx + 0.5) / samples) * scale;
          const y = (py + (sy + 0.5) / samples) * scale;

          let colour = null;
          for (const shape of shapes) if (inside(shape, x, y)) colour = shape.fill;

          if (colour) {
            r += colour[0];
            g += colour[1];
            b += colour[2];
            a += 255;
          }
        }
      }

      const total = samples * samples;
      const offset = (py * size + px) * 4;
      const alpha = a / total;
      // Un-premultiply so edges stay the right colour against any background.
      pixels[offset] = alpha === 0 ? 0 : Math.round(r / total / (alpha / 255));
      pixels[offset + 1] = alpha === 0 ? 0 : Math.round(g / total / (alpha / 255));
      pixels[offset + 2] = alpha === 0 ? 0 : Math.round(b / total / (alpha / 255));
      pixels[offset + 3] = Math.round(alpha);
    }
  }

  return pixels;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([length, body, crc]);
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let c = -1;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return c ^ -1;
}

function png(size) {
  const pixels = render(size);
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * (size * 4 + 1)] = 0; // no filter
    pixels.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const size of [180, 512]) {
  const file = new URL(`../public/icon-${size}.png`, import.meta.url);
  writeFileSync(file, png(size));
  console.log(`wrote icon-${size}.png`);
}
