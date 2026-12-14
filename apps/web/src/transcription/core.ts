import type { FlaggedPhrase, PhraseCategory } from '@dialer/shared-types';

/* The parts of live transcription that have no browser in them: time keeping, reading the provider's messages, and the list of lines. */

export type Speaker = 'agent' | 'customer';
export interface Line { key: string; speaker: Speaker; startMs: number; endMs: number; text: string; final: boolean; seq: number; /** the sentence is still going on */ open?: boolean }
/** A pause longer than this starts a new line even if the service did not say the sentence had ended. */
const NEW_LINE_AFTER_MS = 2500;
const MAX_LINE = 600;

/**
 * The provider counts time only over the audio it received. While nothing is sent (muted, on hold, reconnecting) its clock stands
 * still, so every piece of audio is noted with the moment of the call it belongs to, and provider times are translated back.
 */
export class StreamClock {
  private parts: { from: number; to: number; callMs: number }[] = [];
  private sent = 0; // milliseconds of audio given to the current stream

  /** `callMs`: when in the call this piece of audio started. */
  add(callMs: number, durationMs: number) {
    const last = this.parts[this.parts.length - 1];
    // joined while it simply carries on; a gap of more than a quarter second starts a new part
    if (last && Math.abs(callMs - (last.callMs + (last.to - last.from))) < 250) last.to += durationMs;
    else this.parts.push({ from: this.sent, to: this.sent + durationMs, callMs });
    this.sent += durationMs;
  }

  /** The moment of the call for a time the provider reports (milliseconds into its stream). */
  toCall(streamMs: number): number {
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i];
      if (streamMs >= p.from) return Math.round(p.callMs + Math.min(streamMs, p.to) - p.from);
    }
    return Math.round(this.parts[0]?.callMs ?? streamMs);
  }

  /** A new connection starts its own clock at zero. */
  reset() { this.parts = []; this.sent = 0; }
}

export interface Heard { text: string; final: boolean; startMs: number; endMs: number; /** the speaker paused: the sentence is over */ sentenceEnd?: boolean }

/** One streaming result from the provider, or null for every other kind of message. */
export function parseResult(raw: string): Heard | null {
  let m: { type?: string; speech_final?: boolean; is_final?: boolean; start?: number; duration?: number; channel?: { alternatives?: { transcript?: string }[] } };
  try { m = JSON.parse(raw); } catch { return null; }
  if (m?.type !== 'Results') return null;
  const text = m.channel?.alternatives?.[0]?.transcript?.trim() ?? '';
  const startMs = (m.start ?? 0) * 1000;
  return { text, final: !!m.is_final, startMs, endMs: startMs + (m.duration ?? 0) * 1000, sentenceEnd: !!m.speech_final };
}

/**
 * The lines on screen. The service sends a sentence in pieces: final pieces of one speaker are joined into one line until the speaker
 * pauses. The words not yet final are shown separately and replaced as they firm up. Lines are ordered by when they were said.
 */
export function addHeard(lines: Line[], speaker: Speaker, h: Heard, seq: number): Line[] {
  const rest = lines.filter((l) => !(l.speaker === speaker && !l.final));
  const open = [...rest].reverse().find((l) => l.speaker === speaker && l.open);
  const close = (list: Line[]) => list.map((l) => (l === open ? { ...l, open: false } : l));
  if (!h.text) {
    if (!h.final) return lines;
    return h.sentenceEnd && open ? close(rest) : rest;
  }
  const order = (list: Line[]) => list.sort((a, b) => a.startMs - b.startMs);
  if (!h.final) return order([...rest, { key: `${speaker}-live`, speaker, startMs: h.startMs, endMs: h.endMs, text: h.text, final: false, seq }]);
  if (open && h.startMs - open.endMs < NEW_LINE_AFTER_MS && open.text.length + h.text.length < MAX_LINE) {
    return rest.map((l) => (l === open ? { ...l, text: `${l.text} ${h.text}`, endMs: h.endMs, open: !h.sentenceEnd } : l));
  }
  return order([...close(rest), { key: `${speaker}-${seq}`, speaker, startMs: h.startMs, endMs: h.endMs, text: h.text, final: true, seq, open: !h.sentenceEnd }]);
}

/** What may be sent right now. Muted: the agent's audio is not sent. On hold: nothing from either side is. */
export const maySend = (speaker: Speaker, call: { state: string; muted: boolean; held?: boolean }) =>
  call.state === 'in_call' && !call.held && !(speaker === 'agent' && call.muted);

/** Below this peak (of 32767) a piece of audio is silence or line noise, not someone speaking. */
const SOUND_PEAK = 400;
export const hasSound = (pcm: Int16Array) => pcm.some((v) => v > SOUND_PEAK || v < -SOUND_PEAK);

export const QUIET_AFTER_MS = 10_000;
/** Speakers whose audio is being sent but has carried no sound for a while. `since`: the last moment each one was heard (or could not be). */
export const quietSpeakers = (since: Record<Speaker, number>, now: number): Speaker[] => (['agent', 'customer'] as const).filter((s) => now - since[s] >= QUIET_AFTER_MS);

/** A sentence nobody added to for this long is over, even when the service never said so. */
const IDLE_AFTER_MS = 3000;
/** Closes such sentences, so they are saved (and checked for alert phrases) while the call goes on. The same list when nothing changes. */
export function closeIdle(lines: Line[], nowMs: number): Line[] {
  const idle = (l: Line) => !!l.open && nowMs - l.endMs >= IDLE_AFTER_MS && !lines.some((x) => x.speaker === l.speaker && !x.final);
  return lines.some(idle) ? lines.map((l) => (idle(l) ? { ...l, open: false } : l)) : lines;
}

export interface ShownLine { key: string; speaker: Speaker; startMs: number; text: string; /** still being written */ pending?: boolean }

/**
 * What the screen shows during a call: the text the server holds (the same for both people), then this device's words that are not
 * in it yet. `saved` are the keys of this device's lines that the server's text already includes or has dropped as a repeat.
 */
export function withShared(shared: { speaker: Speaker; startMs: number; endMs: number; text: string }[], local: Line[], saved: ReadonlySet<string>): ShownLine[] {
  // what was heard of the other person gives way to their own words for the same moments
  const theirEnd = Math.max(-1, ...shared.filter((l) => l.speaker === 'customer').map((l) => l.endMs));
  const mine = local.filter((l) => !saved.has(l.key) && (l.speaker === 'agent' || l.startMs >= theirEnd));
  return [
    ...shared.map((l, i) => ({ key: `s-${l.speaker}-${l.startMs}-${i}`, speaker: l.speaker, startMs: l.startMs, text: l.text })),
    ...mine.map((l) => ({ key: l.key, speaker: l.speaker, startMs: l.startMs, text: l.text, pending: !l.final })),
  ].sort((a, b) => a.startMs - b.startMs);
}

/** When a sentence has phrases of more than one group, the first of these decides its colour. */
const FIRST: PhraseCategory[] = ['risk', 'sensitive', 'request'];
const pattern = (phrase: string) => phrase.normalize('NFC').trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s,.\\-]+');

/** Whether the text uses the word or phrase, as whole words and whatever its capitals. */
export const saysPhrase = (text: string, phrase: string) =>
  !!phrase.trim() && new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${pattern(phrase)}(?![\\p{L}\\p{M}\\p{N}])`, 'iu').test(text.normalize('NFC'));

/**
 * A sentence cut at the flagged phrases in it, and the group that colours the whole sentence (null: an ordinary one). Whole words
 * only, the same rule the server flags by.
 */
export function flagSentence(text: string, flags: FlaggedPhrase[]): { category: PhraseCategory | null; parts: { text: string; category: PhraseCategory | null }[] } {
  if (!flags.length) return { category: null, parts: [{ text, category: null }] };
  // the longer phrase first, so "debit card" is not cut as "card"
  const list = [...flags].sort((a, b) => b.phrase.length - a.phrase.length);
  const cut = text.normalize('NFC').split(new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(${list.map((f) => pattern(f.phrase)).join('|')})(?![\\p{L}\\p{M}\\p{N}])`, 'iu'));
  const parts = cut.map((piece, i) => ({ text: piece, category: i % 2 ? list.find((f) => new RegExp(`^(?:${pattern(f.phrase)})$`, 'iu').test(piece))?.category ?? 'risk' : null }));
  return { category: FIRST.find((c) => parts.some((p) => p.category === c)) ?? null, parts };
}
