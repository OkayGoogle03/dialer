import { BadRequestException } from '@nestjs/common';

/** Largest file a chat takes, and how many a chat may hold. */
export const MAX_FILE_BYTES = 1_500_000;
export const MAX_FILES_PER_CHAT = 10;

const starts = (b: Buffer, ...bytes: number[]) => bytes.every((v, i) => b[i] === v);
const ascii = (b: Buffer, at: number, s: string) => b.subarray(at, at + s.length).toString('latin1') === s;

/** What a file must look like inside for the ending of its name. A name alone proves nothing. */
const KINDS: Record<string, (b: Buffer) => boolean> = {
  png: (b) => starts(b, 0x89, 0x50, 0x4e, 0x47),
  jpg: (b) => starts(b, 0xff, 0xd8, 0xff),
  jpeg: (b) => starts(b, 0xff, 0xd8, 0xff),
  gif: (b) => ascii(b, 0, 'GIF8'),
  webp: (b) => ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP'),
  pdf: (b) => ascii(b, 0, '%PDF'),
  docx: (b) => starts(b, 0x50, 0x4b),
  xlsx: (b) => starts(b, 0x50, 0x4b),
  doc: (b) => starts(b, 0xd0, 0xcf, 0x11, 0xe0),
  xls: (b) => starts(b, 0xd0, 0xcf, 0x11, 0xe0),
  txt: (b) => !b.includes(0),
  csv: (b) => !b.includes(0),
};
export const ALLOWED_FILE_TYPES = Object.keys(KINDS);

/** A safe name to show and to download under: no folders, no control characters, at most 120 characters. */
export function safeFileName(raw: string): string {
  const base = raw.normalize('NFC').split(/[\\/]/).pop() ?? '';
  // control characters are exactly what is being removed
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f"<>:|?*]/g, '').replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
  if (cleaned.length <= 120) return cleaned;
  const dot = cleaned.lastIndexOf('.');
  const ext = dot > 0 ? cleaned.slice(dot) : '';
  return cleaned.slice(0, 120 - ext.length) + ext;
}

/** Checks an uploaded file and returns the name to keep it under. Throws a plain 400 when it is not allowed. */
export function checkUpload(rawName: string, data: Buffer | undefined): { name: string } {
  if (!data || data.length === 0) throw new BadRequestException('Choose a file to send');
  if (data.length > MAX_FILE_BYTES) throw new BadRequestException(`The file is too big. The most is ${(MAX_FILE_BYTES / 1_000_000).toFixed(1)} MB.`);
  const name = safeFileName(rawName);
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  const looksRight = KINDS[ext];
  if (!name || !looksRight) throw new BadRequestException(`This kind of file cannot be sent. Allowed: ${ALLOWED_FILE_TYPES.join(', ')}.`);
  if (!looksRight(data)) throw new BadRequestException('The file is not what its name says');
  return { name };
}

const words = (s: string) => s.toLowerCase().normalize('NFC').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2);
export const WANTS_AGENT = /^\s*(agent|human|person|operator|representative|talk to (an? )?(agent|person|human))\s*[.!]?\s*$/i;

/**
 * Which option a typed message means: the one whose name is the same, else the one that shares the most words with it.
 * No guessing beyond that: with no shared word the answer is none and the bot asks again.
 */
export function matchOption<T extends { label: string }>(text: string, options: T[]): T | null {
  const t = text.trim().toLowerCase();
  const exact = options.find((o) => o.label.trim().toLowerCase() === t);
  if (exact) return exact;
  const mine = new Set(words(text));
  let best: T | null = null;
  let bestShared = 0;
  for (const o of options) {
    const shared = words(o.label).filter((w) => mine.has(w)).length;
    if (shared > bestShared) { best = o; bestShared = shared; }
  }
  return best;
}

/** What a website may pass along with a chat (data-context-* on the chat button): a few short plain values. */
export function cleanContext(input: unknown): Record<string, string> | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (Object.keys(out).length >= 10) break;
    if (!/^[A-Za-z0-9_-]{1,30}$/.test(k) || typeof v !== 'string') continue;
    // eslint-disable-next-line no-control-regex
    const value = v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 100);
    if (value) out[k] = value;
  }
  const keys = Object.keys(out);
  if (!keys.length) return null;
  return JSON.stringify(out).length <= 1000 ? out : null;
}

export interface BotRow { id: string; parent_id: string | null; label: string; reply: string; handoff: number | boolean; sort_order: number }
export const MAX_BOT_NODES = 60;
export const MAX_BOT_DEPTH = 3;
