/**
 * Gera os ícones PNG RGB opacos (sem canal alpha) da Vitrine Inspira a partir
 * da geometria oficial de web/assets/brand/vitrine-icon.svg, usando apenas
 * módulos nativos do Node.js (zero dependências externas).
 *
 * Uso: node scripts/create-vitrine-icons.mjs
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const root = fileURLToPath(new URL('../', import.meta.url));
const brandDir = resolve(root, 'web/assets/brand');

const VIEW_MIN = 10;
const VIEW_SIZE = 125;
const CENTER = 72.5;

const BG_RGB = [0xba, 0xff, 0x29]; // #BAFF29
const FG_RGB = [0x13, 0x38, 0x24]; // #133824

const BLADE_LEFT = [
  [31.04592, 33.59694],
  [47.62755, 33.59694],
  [72.5, 88.44388],
  [72.5, 111.40306],
  [58.46939, 102.47449]
];

const BLADE_RIGHT = [
  [72.5, 88.44388],
  [96.7347, 33.59694],
  [113.95408, 33.59694],
  [86.53061, 102.47449],
  [72.5, 111.40306]
];

function scalePolygon(points, factor) {
  if (factor === 1) return points;
  return points.map(([x, y]) => [
    CENTER + (x - CENTER) * factor,
    CENTER + (y - CENTER) * factor
  ]);
}

function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    const intersect = (yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function renderIconPng(size, symbolScale = 1.0, samples = 4) {
  const left = scalePolygon(BLADE_LEFT, symbolScale);
  const right = scalePolygon(BLADE_RIGHT, symbolScale);
  const stride = 1 + size * 3;
  const raw = Buffer.alloc(size * stride);
  const sampleCount = samples * samples;

  for (let py = 0; py < size; py++) {
    const rowStart = py * stride;
    raw[rowStart] = 0; // filter type None
    for (let px = 0; px < size; px++) {
      let fgHits = 0;
      for (let sy = 0; sy < samples; sy++) {
        const y = VIEW_MIN + ((py + (sy + 0.5) / samples) / size) * VIEW_SIZE;
        for (let sx = 0; sx < samples; sx++) {
          const x = VIEW_MIN + ((px + (sx + 0.5) / samples) / size) * VIEW_SIZE;
          if (pointInPolygon(x, y, left) || pointInPolygon(x, y, right)) {
            fgHits++;
          }
        }
      }
      const t = fgHits / sampleCount;
      const offset = rowStart + 1 + px * 3;
      raw[offset] = Math.round(BG_RGB[0] * (1 - t) + FG_RGB[0] * t);
      raw[offset + 1] = Math.round(BG_RGB[1] * (1 - t) + FG_RGB[1] * t);
      raw[offset + 2] = Math.round(BG_RGB[2] * (1 - t) + FG_RGB[2] * t);
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth: 8
  ihdr[9] = 2; // color type: 2 (RGB opaco, sem canal alpha)
  ihdr[10] = 0; // compression: deflate
  ihdr[11] = 0; // filter: adaptive
  ihdr[12] = 0; // interlace: none

  const idat = deflateSync(raw, { level: 9 });
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

const specs = [
  ['apple-touch-icon.png', 180, 1.0],
  ['icon-192.png', 192, 1.0],
  ['icon-512.png', 512, 1.0],
  ['icon-maskable-512.png', 512, 0.86]
];

for (const [name, size, scale] of specs) {
  const buf = renderIconPng(size, scale, 4);
  writeFileSync(resolve(brandDir, name), buf);
  console.log(`Generated ${name} (${size}x${size}, scale=${scale}, ${buf.length} bytes)`);
}
