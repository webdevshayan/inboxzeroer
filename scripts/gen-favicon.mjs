// One-shot generator for src/app/favicon.ico — a 16x16 32bpp BMP-in-ICO:
// sky-blue tile with a white envelope stripe (inbox glyph), no alpha trickery.
// Run: node scripts/gen-favicon.mjs   (commit only the emitted .ico)
import { writeFileSync } from "node:fs";

const W = 16;
const H = 16;
const PIXELS = W * H * 4; // BGRA
const AND_MASK_ROW = ((W + 31) >> 3) & ~1; // rows padded to 4 bytes for 16px
const AND_MASK = AND_MASK_ROW * H;
const IMAGE_SIZE = 40 + PIXELS + AND_MASK; // BITMAPINFOHEADER + pixels + mask

function header() {
  const b = Buffer.alloc(6 + 16);
  b.writeUInt16LE(0, 0); // reserved
  b.writeUInt16LE(1, 2); // type: icon
  b.writeUInt16LE(1, 4); // one image
  b.writeUInt8(W, 6);
  b.writeUInt8(H, 7);
  b.writeUInt8(0, 8); // palette
  b.writeUInt8(0, 9); // reserved
  b.writeUInt16LE(1, 10); // planes
  b.writeUInt16LE(32, 12); // bpp
  b.writeUInt32LE(IMAGE_SIZE, 14);
  b.writeUInt32LE(22, 18); // data offset
  return b;
}

function dib() {
  const b = Buffer.alloc(40);
  b.writeUInt32LE(40, 0);
  b.writeInt32LE(W, 4);
  b.writeInt32LE(H * 2, 8); // ICO doubles the reported height
  b.writeUInt16LE(1, 12);
  b.writeUInt16LE(32, 14);
  b.writeUInt32LE(0, 16); // BI_RGB
  b.writeUInt32LE(PIXELS, 20);
  return b;
}

const SKY = [233, 165, 14]; // BGR of #0ea5e9
const WHITE = [255, 255, 255];

function pixels() {
  const b = Buffer.alloc(PIXELS);
  for (let y = 0; y < H; y += 1) {
    const row = H - 1 - y; // bottom-up rows
    for (let x = 0; x < W; x += 1) {
      // envelope: white flap band at rows 5..6, letter body sky blue
      const color = y >= 5 && y <= 6 ? WHITE : SKY;
      const at = (row * W + x) * 4;
      b[at] = color[0];
      b[at + 1] = color[1];
      b[at + 2] = color[2];
      b[at + 3] = 255;
    }
  }
  return b;
}

const out = Buffer.concat([header(), dib(), pixels(), Buffer.alloc(AND_MASK)]);
writeFileSync(new URL("../src/app/favicon.ico", import.meta.url), out);
console.log(`wrote src/app/favicon.ico (${out.length} bytes)`);
