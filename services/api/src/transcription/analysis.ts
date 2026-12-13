import type { TalkMeasures } from '@dialer/shared-types';

/* Talk measures and phrase matching. Both work on the saved lines, so no database and no browser are needed here. */

/** A quiet stretch longer than this, with nobody speaking, is counted as a silence. */
export const SILENCE_OVER_MS = 3000;
/** Both speaking at once for longer than this is counted. Shorter is normal turn taking. */
export const OVERLAP_OVER_MS = 500;

export interface Spoken { speaker: string; startMs: number; endMs: number }
type Span = [number, number];

/** The same moments counted once: sorted, with touching and overlapping pieces joined. */
function union(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}
const sum = (list: number[]) => list.reduce((n, v) => n + v, 0);
const total = (spans: Span[]) => sum(spans.map(([from, to]) => to - from));

export function measure(lines: Spoken[]): TalkMeasures {
  const of = (speaker: string) => union(lines.filter((l) => l.speaker === speaker).map((l): Span => [l.startMs, Math.max(l.startMs, l.endMs)]));
  const agent = of('agent');
  const customer = of('customer');
  const anyone = union([...agent, ...customer].map(([a, b]): Span => [a, b]));
  const silences = anyone.slice(1).map((s, i) => s[0] - anyone[i][1]).filter((gap) => gap > SILENCE_OVER_MS);
  const overlaps = agent.flatMap(([a, b]) => customer.map(([c, d]) => Math.min(b, d) - Math.max(a, c))).filter((ms) => ms > OVERLAP_OVER_MS);
  return { agentTalkMs: total(agent), customerTalkMs: total(customer), silenceCount: silences.length, silenceMs: sum(silences), overlapCount: overlaps.length, overlapMs: sum(overlaps) };
}

/**
 * Whether the text uses the phrase: capital letters do not matter, any spacing between its words will do, and it must stand as whole
 * words. Letters include their vowel signs, so a Devanagari word does not match inside a longer one. English written in Devanagari
 * (or the reverse) is a different spelling and needs its own phrase.
 */
export function usesPhrase(text: string, phrase: string): boolean {
  const words = phrase.normalize('NFC').trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!words[0]) return false;
  return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${words.join('[\\s,.\\-]+')}(?![\\p{L}\\p{M}\\p{N}])`, 'iu').test(text.normalize('NFC'));
}
