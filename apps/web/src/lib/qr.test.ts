import { describe, expect, it } from 'vitest';
import { formatBits, makeQr, remainder } from './qr';

/** Reads a finished code back: format, unmask, collect the codewords, check the error correction, and decode the text. */
function readBack(qr: ReturnType<typeof makeQr>): string {
  const { size, modules, version } = qr;
  const get = (x: number, y: number) => modules[y][x];
  // the format bits, read from the first copy, must be what the mask says
  let fmt = 0;
  for (let i = 0; i <= 5; i++) fmt |= (get(8, i) ? 1 : 0) << i;
  fmt |= (get(8, 7) ? 1 : 0) << 6; fmt |= (get(8, 8) ? 1 : 0) << 7; fmt |= (get(7, 8) ? 1 : 0) << 8;
  for (let i = 9; i < 15; i++) fmt |= (get(14 - i, 8) ? 1 : 0) << i;
  expect(fmt).toBe(formatBits(qr.mask));
  // the squares that carry data are all but the fixed patterns
  const fixed = functionMap(size, version);
  const inv = (x: number, y: number) => [(x + y) % 2 === 0, y % 2 === 0, x % 3 === 0, (x + y) % 3 === 0, (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    ((x * y) % 2) + ((x * y) % 3) === 0, (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, ((((x + y) % 2) + ((x * y) % 3)) % 2) === 0][qr.mask];
  const bits: number[] = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j; const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
      if (!fixed[y][x]) bits.push((get(x, y) !== inv(x, y)) ? 1 : 0);
    }
  }
  const cw: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) cw.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  return decodeCodewords(cw, version);
}

function functionMap(size: number, version: number): boolean[][] {
  // the same squares the encoder fixes, listed again here on purpose so the two are checked against each other
  const f = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const mark = (x: number, y: number) => { if (x >= 0 && y >= 0 && x < size && y < size) f[y][x] = true; };
  for (let i = 0; i < size; i++) { mark(6, i); mark(i, 6); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) mark(cx + dx, cy + dy);
  const ALIGN: Record<number, number[]> = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };
  const pos = ALIGN[version];
  pos.forEach((cx, i) => pos.forEach((cy, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) mark(cx + dx, cy + dy);
  }));
  for (let i = 0; i < 9; i++) { mark(8, i); mark(i, 8); }
  for (let i = 0; i < 8; i++) { mark(size - 1 - i, 8); mark(8, size - 1 - i); }
  if (version >= 7) for (let i = 0; i < 18; i++) { const a2 = size - 11 + (i % 3); const b2 = Math.floor(i / 3); mark(a2, b2); mark(b2, a2); }
  return f;
}

const BLOCKS: Record<number, [number, number, number, number, number]> = {
  1: [10, 1, 16, 0, 0], 2: [16, 1, 28, 0, 0], 3: [26, 1, 44, 0, 0], 4: [18, 2, 32, 0, 0], 5: [24, 2, 43, 0, 0],
  6: [16, 4, 27, 0, 0], 7: [18, 4, 31, 0, 0], 8: [22, 2, 38, 2, 39], 9: [22, 3, 36, 2, 37], 10: [26, 4, 43, 1, 44],
};

function decodeCodewords(cw: number[], version: number): string {
  const [ec, a, ad, b, bd] = BLOCKS[version];
  const n = a + b;
  const lens = Array.from({ length: n }, (_, i) => (i < a ? ad : bd));
  const data: number[][] = lens.map(() => []);
  let at = 0;
  for (let i = 0; i < Math.max(ad, bd); i++) for (let k = 0; k < n; k++) if (i < lens[k]) data[k].push(cw[at++]);
  const ecs: number[][] = lens.map(() => []);
  for (let i = 0; i < ec; i++) for (let k = 0; k < n; k++) ecs[k].push(cw[at++]);
  // every block must have the error correction its data calls for
  data.forEach((d, k) => expect(ecs[k]).toEqual(remainder(d, ec)));
  const flat = data.flat();
  const bitsOf = flat.map((x) => x.toString(2).padStart(8, '0')).join('');
  expect(bitsOf.slice(0, 4)).toBe('0100');
  const lenBits = version <= 9 ? 8 : 16;
  const len = parseInt(bitsOf.slice(4, 4 + lenBits), 2);
  const out: number[] = [];
  for (let i = 0; i < len; i++) out.push(parseInt(bitsOf.slice(4 + lenBits + i * 8, 4 + lenBits + i * 8 + 8), 2));
  return new TextDecoder().decode(new Uint8Array(out));
}

describe('QR code encoder', () => {
  it('uses the standard format bits (level M, mask 0 is 101010000010010)', () => {
    expect(formatBits(0)).toBe(0b101010000010010);
    expect(formatBits(1)).toBe(0b101000100100101);
  });
  it('computes error correction as the standard does (the "HELLO WORLD" 1-M example)', () => {
    // data codewords of version 1-M for "HELLO WORLD" in alphanumeric mode, with the published error correction bytes
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    expect(remainder(data, 10)).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  });
  it('turns a text into a code that reads back to the same text, for every size it supports', () => {
    for (const n of [1, 14, 26, 42, 60, 90, 120, 150, 180, 213]) {
      const text = Array.from({ length: n }, (_, i) => String.fromCharCode(97 + ((i * 7) % 26))).join('');
      const qr = makeQr(text);
      expect(readBack(qr)).toBe(text);
    }
  });
  it('reads back a real two-step link, and text that is not English', () => {
    const uri = 'otpauth://totp/Project%20Dialer:agent%40qa-demo.test?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Project%20Dialer&digits=6&period=30';
    expect(readBack(makeQr(uri))).toBe(uri);
    expect(readBack(makeQr('नमस्ते दुनिया'))).toBe('नमस्ते दुनिया');
  });
  it('has the three corner squares and the timing lines, and refuses text that is too long', () => {
    const qr = makeQr('hello');
    expect(qr.size).toBe(21);
    for (const [x, y] of [[0, 0], [14, 0], [0, 14]]) { expect(qr.modules[y][x]).toBe(true); expect(qr.modules[y + 3][x + 3]).toBe(true); expect(qr.modules[y + 1][x + 1]).toBe(false); }
    expect(() => makeQr('x'.repeat(214))).toThrow();
  });
});

describe('QR code scanned by an independent decoder (jsQR)', () => {
  const scan = async (text: string) => {
    const { default: jsQR } = await import('jsqr');
    const qr = makeQr(text);
    const scale = 6; const quiet = 4; const side = (qr.size + quiet * 2) * scale;
    const px = new Uint8ClampedArray(side * side * 4).fill(255);
    qr.modules.forEach((row, y) => row.forEach((dark, x) => {
      if (!dark) return;
      for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) { const i = (((y + quiet) * scale + dy) * side + (x + quiet) * scale + dx) * 4; px[i] = px[i + 1] = px[i + 2] = 0; }
    }));
    return jsQR(px, side, side)?.data ?? null;
  };
  it('reads a real two-step link back exactly', async () => {
    const uri = 'otpauth://totp/Project%20Dialer:agent%40qa-demo.test?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Project%20Dialer&digits=6&period=30';
    expect(await scan(uri)).toBe(uri);
  });
  it('reads short, medium and the largest texts', async () => {
    for (const n of [5, 40, 100, 160, 213]) { const t = Array.from({ length: n }, (_, i) => String.fromCharCode(65 + ((i * 11) % 26))).join(''); expect(await scan(t)).toBe(t); }
  });
});
