import { measure, usesPhrase } from './analysis';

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
