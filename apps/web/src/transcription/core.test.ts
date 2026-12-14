import { describe, expect, it } from 'vitest';
import { addHeard, closeIdle, flagSentence, hasSound, Line, maySend, parseResult, quietSpeakers, StreamClock, withShared } from './core';

describe('StreamClock: provider time back to call time', () => {
  it('follows the call while audio is continuous', () => {
    const c = new StreamClock();
    for (let i = 0; i < 20; i++) c.add(5000 + i * 100, 100);
    expect(c.toCall(0)).toBe(5000);
    expect(c.toCall(1500)).toBe(6500);
  });

  it('keeps the gap of a mute or hold, which the provider never heard', () => {
    const c = new StreamClock();
    for (let i = 0; i < 10; i++) c.add(i * 100, 100); // first second
    for (let i = 0; i < 10; i++) c.add(31_000 + i * 100, 100); // after 30 s on hold
    expect(c.toCall(500)).toBe(500);
    expect(c.toCall(1200)).toBe(31_200);
  });

  it('starts over after a reconnect, still in call time', () => {
    const c = new StreamClock();
    c.add(0, 100);
    c.reset();
    c.add(60_000, 100);
    expect(c.toCall(0)).toBe(60_000);
  });

  it('is not disturbed by small timer jitter', () => {
    const c = new StreamClock();
    c.add(0, 100); c.add(160, 100); c.add(230, 100);
    expect(c.toCall(250)).toBe(250);
  });
});

describe('parseResult', () => {
  const msg = (o: object) => JSON.stringify({ type: 'Results', start: 1.5, duration: 2, is_final: true, channel: { alternatives: [{ transcript: ' नमस्ते sir ' }] }, ...o });
  it('reads text, times and whether it is final, in any script', () => {
    expect(parseResult(msg({}))).toEqual({ text: 'नमस्ते sir', final: true, startMs: 1500, endMs: 3500, sentenceEnd: false });
    expect(parseResult(msg({ speech_final: true }))!.sentenceEnd).toBe(true);
    expect(parseResult(msg({ is_final: false }))!.final).toBe(false);
  });
  it('ignores other messages and rubbish', () => {
    expect(parseResult('{"type":"Metadata"}')).toBeNull();
    expect(parseResult('not json')).toBeNull();
  });
});

describe('addHeard: the lines on screen', () => {
  const h = (text: string, startMs: number, final: boolean) => ({ text, startMs, endMs: startMs + 500, final });

  it('replaces a speaker\'s unfinished line, and keeps the other speaker\'s', () => {
    let l: Line[] = [];
    l = addHeard(l, 'agent', h('hel', 0, false), 1);
    l = addHeard(l, 'customer', h('yes', 200, false), 2);
    l = addHeard(l, 'agent', h('hello', 0, false), 3);
    expect(l.map((x) => [x.speaker, x.text])).toEqual([['agent', 'hello'], ['customer', 'yes']]);
    l = addHeard(l, 'agent', h('Hello sir.', 0, true), 4);
    expect(l.find((x) => x.speaker === 'agent')).toMatchObject({ text: 'Hello sir.', final: true });
    expect(l).toHaveLength(2);
  });

  it('orders by when it was said, not by when the words arrived', () => {
    let l: Line[] = [];
    l = addHeard(l, 'customer', h('second', 2000, true), 1);
    l = addHeard(l, 'agent', h('first', 1000, true), 2);
    expect(l.map((x) => x.text)).toEqual(['first', 'second']);
  });

  it('joins the pieces of one sentence, and starts a new line after it ends or after a long pause', () => {
    let l: Line[] = addHeard([], 'agent', h('I am calling', 0, true), 1);
    l = addHeard(l, 'agent', { ...h('about your loan.', 600, true), sentenceEnd: true }, 2);
    expect(l.map((x) => [x.text, x.open, x.seq])).toEqual([['I am calling about your loan.', false, 1]]);
    l = addHeard(l, 'agent', h('Are you', 1500, true), 3);
    l = addHeard(l, 'agent', h('there', 9000, true), 4);
    expect(l.map((x) => [x.text, x.open])).toEqual([['I am calling about your loan.', false], ['Are you', false], ['there', true]]);
  });

  it('drops an empty final result together with its unfinished line, and gives lines unique keys', () => {
    let l: Line[] = addHeard([], 'agent', h('um', 0, false), 1);
    l = addHeard(l, 'agent', h('', 0, true), 2);
    expect(l).toEqual([]);
    l = addHeard(l, 'agent', h('a', 0, true), 3);
    l = addHeard(l, 'agent', h('b', 9000, true), 4);
    expect(new Set(l.map((x) => x.key)).size).toBe(2);
  });
});

describe('maySend', () => {
  const call = { state: 'in_call', muted: false, held: false };
  it('sends both speakers in a normal call', () => { expect([maySend('agent', call), maySend('customer', call)]).toEqual([true, true]); });
  it('sends none of the agent\'s audio while muted', () => { expect([maySend('agent', { ...call, muted: true }), maySend('customer', { ...call, muted: true })]).toEqual([false, true]); });
  it('sends nothing on hold or outside a call', () => {
    expect([maySend('agent', { ...call, held: true }), maySend('customer', { ...call, held: true })]).toEqual([false, false]);
    expect(maySend('customer', { ...call, state: 'idle' })).toBe(false);
  });
});

describe('noticing a silent side', () => {
  it('tells sound from silence and line noise', () => {
    expect(hasSound(new Int16Array(1600))).toBe(false);
    expect(hasSound(Int16Array.from([120, -200, 90]))).toBe(false);
    expect(hasSound(Int16Array.from([0, -2000, 0]))).toBe(true);
  });
  it('names a side only after it has been quiet for a while', () => {
    expect(quietSpeakers({ agent: 0, customer: 0 }, 5000)).toEqual([]);
    expect(quietSpeakers({ agent: 9000, customer: 0 }, 12_000)).toEqual(['customer']);
    expect(quietSpeakers({ agent: 0, customer: 0 }, 10_000)).toEqual(['agent', 'customer']);
  });
});

describe('the shared text during a call', () => {
  const local = (key: string, speaker: 'agent' | 'customer', startMs: number, text: string, more: Partial<Line> = {}): Line => ({ key, speaker, startMs, endMs: startMs + 500, text, final: true, seq: 1, ...more });
  const server = (speaker: 'agent' | 'customer', startMs: number, text: string) => ({ speaker, startMs, endMs: startMs + 1000, text });

  it('shows the server\'s lines, then only what this device has that is not in them yet', () => {
    const shown = withShared(
      [server('agent', 0, 'hello'), server('customer', 2000, 'their own words')],
      [local('a1', 'agent', 0, 'hello'), local('c1', 'customer', 2100, 'heard words'), local('a2', 'agent', 5000, 'new'), local('c2', 'customer', 6000, 'heard later', { final: false })],
      new Set(['a1']),
    );
    expect(shown.map((l) => [l.text, !!l.pending])).toEqual([['hello', false], ['their own words', false], ['new', false], ['heard later', true]]);
  });

  it('closes a sentence left open, but not while its speaker is still being heard', () => {
    const open = [local('a1', 'agent', 0, 'one', { open: true })];
    expect(closeIdle(open, 2000)).toBe(open);
    expect(closeIdle(open, 3600)[0].open).toBe(false);
    const talking = [...open, local('a-live', 'agent', 3000, 'two', { final: false })];
    expect(closeIdle(talking, 9000)).toBe(talking);
  });
});

describe('the colour of a sentence', () => {
  const flags = [{ phrase: 'refund', category: 'risk' as const }, { phrase: 'debit card', category: 'sensitive' as const }, { phrase: 'KYC', category: 'request' as const }, { phrase: 'आधार', category: 'request' as const }];
  const of = (text: string) => flagSentence(text, flags).category;

  it('is the group of the phrase said, red before blue before green, and none for ordinary talk', () => {
    expect(of('What is my KYC status?')).toBe('request');
    expect(of('मेरा आधार स्टेटस')).toBe('request');
    expect(of('my Debit  Card and KYC')).toBe('sensitive');
    expect(of('refund to my debit card')).toBe('risk');
    expect(of('Hello, how are you?')).toBeNull();
    expect(of('refunded already')).toBeNull();
  });

  it('marks each phrase in its own colour and keeps the words between', () => {
    expect(flagSentence('refund my debit card now', flags).parts.filter((p) => p.category).map((p) => [p.text, p.category])).toEqual([['refund', 'risk'], ['debit card', 'sensitive']]);
    expect(flagSentence('refund my debit card now', flags).parts.map((p) => p.text).join('')).toBe('refund my debit card now');
  });
});
