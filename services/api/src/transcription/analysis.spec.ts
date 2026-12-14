import { measure, usesPhrase } from './analysis';
import { combine } from './transcription';

const line = (speaker: string, startMs: number, endMs: number) => ({ speaker, startMs, endMs });

describe('talk measures', () => {
  it('adds up each side, long silences and real overlaps', () => {
    const m = measure([line('agent', 0, 4000), line('customer', 3000, 6000), line('agent', 9500, 10_000), line('customer', 13_500, 15_000), line('agent', 14_800, 16_000)]);
    expect(m).toEqual({ agentTalkMs: 5700, customerTalkMs: 4500, silenceCount: 2, silenceMs: 7000, overlapCount: 1, overlapMs: 1000 });
  });
  it('counts a moment once when pieces of one speaker overlap, and has nothing to say about an empty call', () => {
    expect(measure([line('agent', 0, 2000), line('agent', 1000, 3000)]).agentTalkMs).toBe(3000);
    expect(measure([])).toEqual({ agentTalkMs: 0, customerTalkMs: 0, silenceCount: 0, silenceMs: 0, overlapCount: 0, overlapMs: 0 });
  });
});

describe('phrase matching', () => {
  it('ignores capitals and spacing, and matches whole words only', () => {
    expect(usesPhrase('I want a REFUND, now.', 'refund')).toBe(true);
    expect(usesPhrase('please cancel  my account', 'Cancel my account')).toBe(true);
    expect(usesPhrase('refunded yesterday', 'refund')).toBe(false);
    expect(usesPhrase('a+b (test)', '(test)')).toBe(true);
    expect(usesPhrase('anything', '   ')).toBe(false);
  });
  it('matches Devanagari words whole, vowel signs included', () => {
    expect(usesPhrase('मुझे शिकायत करनी है।', 'शिकायत')).toBe(true);
    expect(usesPhrase('मुझे पैसे वापस चाहिए', 'पैसे वापस')).toBe(true);
    expect(usesPhrase('यह कामना है', 'काम')).toBe(false);
  });
});

describe('one transcript from two devices', () => {
  const row = (speaker: string, start_ms: number, end_ms: number, text: string) => ({ speaker, start_ms, end_ms, text });
  const said = (list: ReturnType<typeof combine>) => list.map((r) => `${r.speaker}: ${r.text}`);

  it('prefers each person\'s own microphone and keeps what only the other device heard', () => {
    const own = [row('agent', 0, 1000, 'hello'), row('customer', 2000, 3000, 'heard hi'), row('customer', 20_000, 21_000, 'only heard')];
    const other = [row('agent', 2100, 3100, 'hi'), row('customer', 100, 1100, 'heard hello'), row('customer', 9000, 9500, 'missed by my mic')];
    expect(said(combine(own, other))).toEqual(['agent: hello', 'customer: hi', 'agent: missed by my mic', 'customer: only heard']);
  });

  it('is what this device saved when the other saved nothing', () => {
    expect(said(combine([row('agent', 0, 500, 'me'), row('customer', 600, 900, 'them')], []))).toEqual(['agent: me', 'customer: them']);
  });
});
