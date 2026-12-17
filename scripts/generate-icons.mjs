import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const iconsDir = path.join(rootDir, 'public', 'icons');

const SIZES = [16, 48, 128];

// Precompute IEEE 802.3 CRC32 lookup table
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);

  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);

  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function distToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq));
  const cx = ax + t * vx;
  const cy = ay + t * vy;
  return Math.hypot(px - cx, py - cy);
}

function isInsideShield(u, v) {
  const dx = Math.abs(u - 0.5);
  const topY = 0.08 + 0.08 * (dx / 0.39);
  if (v < topY || v > 0.92) {
    return false;
  }
  if (v <= 0.46) {
    return dx <= 0.39;
  }
  const progress = (v - 0.46) / (0.92 - 0.46);
  const halfWidth = 0.39 * (1 - Math.pow(progress, 1.65));
  return dx <= halfWidth;
}

function isInsideCheckmark(u, v) {
  const d1 = distToSegment(u, v, 0.33, 0.51, 0.46, 0.64);
  const d2 = distToSegment(u, v, 0.46, 0.64, 0.68, 0.39);
  return Math.min(d1, d2) <= 0.055;
}

function generateShieldPng(size) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);

  for (let y = 0; y < size; y += 1) {
    const rowOffset = y * stride;
    raw[rowOffset] = 0; // PNG filter type 0 (None)
    const v = (y + 0.5) / size;

    for (let x = 0; x < size; x += 1) {
      const u = (x + 0.5) / size;
      const pxOffset = rowOffset + 1 + x * 4;

      if (isInsideShield(u, v)) {
        if (isInsideCheckmark(u, v)) {
          // Crisp white checkmark
          raw[pxOffset] = 0xff;
          raw[pxOffset + 1] = 0xff;
          raw[pxOffset + 2] = 0xff;
          raw[pxOffset + 3] = 0xff;
        } else {
          // Solid emerald shield (#16A34A)
          raw[pxOffset] = 0x16;
          raw[pxOffset + 1] = 0xa3;
          raw[pxOffset + 2] = 0x4a;
          raw[pxOffset + 3] = 0xff;
        }
      } else {
        // Transparent background
        raw[pxOffset] = 0x00;
        raw[pxOffset + 1] = 0x00;
        raw[pxOffset + 2] = 0x00;
        raw[pxOffset + 3] = 0x00;
      }
    }
  }

  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const compressed = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

fs.mkdirSync(iconsDir, { recursive: true });

for (const size of SIZES) {
  const pngBuffer = generateShieldPng(size);
  const outPath = path.join(iconsDir, `icon-${size}.png`);
  fs.writeFileSync(outPath, pngBuffer);
  console.log(`Generated ${path.relative(rootDir, outPath)} (${pngBuffer.length} bytes)`);
}
