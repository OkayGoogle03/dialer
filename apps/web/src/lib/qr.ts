/**
 * A small QR code encoder (byte mode, error correction level M, versions 1 to 10: up to 213 bytes). It is here so the two-step setup can show
 * a code to scan without adding a library. The text is turned into dark and light squares; nothing is sent anywhere.
 */

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function generator(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    poly.forEach((c, j) => { next[j] ^= c; next[j + 1] ^= mul(c, EXP[i]); });
    poly = next;
  }
  return poly;
}

/** The error correction codewords of one block of data. */
export function remainder(data: number[], degree: number): number[] {
  const gen = generator(degree);
  const res = new Array(degree).fill(0);
  for (const b of data) {
    const f = b ^ (res.shift() as number);
    res.push(0);
    for (let i = 0; i < degree; i++) res[i] ^= mul(gen[i + 1], f);
  }
  return res;
}

/** Level M: [error correction codewords per block, blocks of the first kind, data codewords in each, blocks of the second kind, data codewords in each]. */
const M_TABLE: Record<number, [number, number, number, number, number]> = {
  1: [10, 1, 16, 0, 0], 2: [16, 1, 28, 0, 0], 3: [26, 1, 44, 0, 0], 4: [18, 2, 32, 0, 0], 5: [24, 2, 43, 0, 0],
  6: [16, 4, 27, 0, 0], 7: [18, 4, 31, 0, 0], 8: [22, 2, 38, 2, 39], 9: [22, 3, 36, 2, 37], 10: [26, 4, 43, 1, 44],
};
const ALIGN: Record<number, number[]> = {
  1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50],
};
const dataCapacity = (v: number) => { const [, a, ad, b, bd] = M_TABLE[v]; return a * ad + b * bd; };
export const MAX_BYTES = 213;

const bit = (n: number, i: number) => ((n >>> i) & 1) !== 0;

function encodeData(bytes: number[], version: number): number[] {
  const bits: number[] = [];
  const push = (value: number, len: number) => { for (let i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  push(0b0100, 4);
  push(bytes.length, version <= 9 ? 8 : 16);
  bytes.forEach((b) => push(b, 8));
  const capBits = dataCapacity(version) * 8;
  push(0, Math.min(4, capBits - bits.length));
  while (bits.length % 8) bits.push(0);
  const out: number[] = [];
  for (let i = 0; i < bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; out.length < dataCapacity(version); pad ^= 0xec ^ 0x11) out.push(pad);
  return out;
}

/** Splits the data into blocks, adds each block's error correction, and interleaves them as the standard says. */
export function codewords(data: number[], version: number): number[] {
  const [ec, a, ad, b, bd] = M_TABLE[version];
  const blocks: number[][] = [];
  let at = 0;
  for (let i = 0; i < a + b; i++) { const n = i < a ? ad : bd; blocks.push(data.slice(at, at + n)); at += n; }
  const ecs = blocks.map((d) => remainder(d, ec));
  const out: number[] = [];
  for (let i = 0; i < Math.max(ad, bd); i++) blocks.forEach((d) => { if (i < d.length) out.push(d[i]); });
  for (let i = 0; i < ec; i++) ecs.forEach((e) => out.push(e[i]));
  return out;
}

export interface QrCode { size: number; modules: boolean[][]; version: number; mask: number }

const utf8 = (s: string): number[] => [...new TextEncoder().encode(s)];

/** The format bits: level M and the mask, protected by a BCH code, then XORed with the standard pattern. */
export function formatBits(mask: number): number {
  const data = (0 << 3) | mask; // level M is 00
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

function penalty(m: boolean[][], size: number): number {
  let total = 0;
  const lines = (get: (a: number, b: number) => boolean) => {
    for (let a = 0; a < size; a++) {
      let run = 1;
      for (let b = 1; b <= size; b++) {
        if (b < size && get(a, b) === get(a, b - 1)) run++;
        else { if (run >= 5) total += 3 + (run - 5); run = 1; }
      }
      const s = Array.from({ length: size }, (_, b) => (get(a, b) ? '1' : '0')).join('');
      for (const pat of ['10111010000', '00001011101']) { let i = s.indexOf(pat); while (i >= 0) { total += 40; i = s.indexOf(pat, i + 1); } }
    }
  };
  lines((y, x) => m[y][x]);
  lines((x, y) => m[y][x]);
  for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) { const c = m[y][x]; if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) total += 3; }
  const dark = m.reduce((n, row) => n + row.filter(Boolean).length, 0);
  const k = Math.ceil(Math.abs(dark * 20 - size * size * 10) / (size * size)) - 1;
  return total + Math.max(0, k) * 10;
}

/** Makes the code for a text. Throws when the text is longer than the 213 bytes this encoder takes. */
export function makeQr(text: string): QrCode {
  const bytes = utf8(text);
  let version = 1;
  while (version <= 10 && bytes.length + 2 + (version <= 9 ? 0 : 1) > dataCapacity(version)) version++;
  if (version > 10) throw new Error('The text is too long for a QR code here');
  const all = codewords(encodeData(bytes, version), version);
  const size = 17 + 4 * version;
  const modules = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const set = (x: number, y: number, dark: boolean) => { if (x >= 0 && y >= 0 && x < size && y < size) { modules[y][x] = dark; fixed[y][x] = true; } };

  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, d !== 2 && d !== 4); }
  }
  const pos = ALIGN[version];
  pos.forEach((cx, i) => pos.forEach((cy, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  const drawFormat = (mask: number) => {
    const bits = formatBits(mask);
    for (let i = 0; i <= 5; i++) set(8, i, bit(bits, i));
    set(8, 7, bit(bits, 6)); set(8, 8, bit(bits, 7)); set(7, 8, bit(bits, 8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(bits, i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(bits, i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(bits, i));
    set(8, size - 8, true);
  };
  drawFormat(0);
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) { const a = size - 11 + (i % 3); const b = Math.floor(i / 3); set(a, b, bit(bits, i)); set(b, a, bit(bits, i)); }
  }
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (!fixed[y][x] && i < all.length * 8) { modules[y][x] = bit(all[i >>> 3], 7 - (i & 7)); i++; }
      }
    }
  }
  const apply = (mask: number) => {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      if (fixed[y][x]) continue;
      const inv = [(x + y) % 2 === 0, y % 2 === 0, x % 3 === 0, (x + y) % 3 === 0, (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
        ((x * y) % 2) + ((x * y) % 3) === 0, (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, ((((x + y) % 2) + ((x * y) % 3)) % 2) === 0][mask];
      if (inv) modules[y][x] = !modules[y][x];
    }
  };
  let best = 0;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    apply(mask); drawFormat(mask);
    const score = penalty(modules, size);
    if (score < bestScore) { best = mask; bestScore = score; }
    apply(mask);
  }
  apply(best); drawFormat(best);
  return { size, modules, version, mask: best };
}
