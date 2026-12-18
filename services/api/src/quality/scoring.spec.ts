import type { QaCriterion } from '@dialer/shared-types';
import { measure } from '../transcription/analysis';
import { customerMood, scoreCall, ScoredLine, STARTER_CRITERIA } from './scoring';

const line = (speaker: 'agent' | 'customer', startMs: number, text: string, endMs = startMs + 2000): ScoredLine => ({ speaker, startMs, endMs, text });
const crit = (over: Partial<QaCriterion>): QaCriterion => ({ name: 'C', kind: 'says', phrases: [], place: 'any', seconds: null, min: null, max: null, weight: 10, ...over });
const run = (criteria: QaCriterion[], lines: ScoredLine[]) => scoreCall(criteria, lines, measure(lines));

describe('scoring a call', () => {
  const call = [
    line('agent', 1000, 'Hello, thank you for calling. How may I help you?'),
    line('customer', 6000, 'I want to know my KYC status.'),
    line('agent', 12000, 'Sure, please give me a moment.'),
    line('agent', 90000, 'Your KYC is complete. Is there anything else I can help with?'),
    line('customer', 95000, 'No, thank you so much, that was very helpful.'),
    line('agent', 98000, 'Thank you, have a good day.'),
  ];

  it('checks what was said, and where', () => {
    const r = run([
      crit({ name: 'greets', place: 'start', seconds: 10, phrases: ['hello', 'good morning'] }),
      crit({ name: 'offers help', place: 'end', seconds: 20, phrases: ['anything else'] }),
      crit({ name: 'offers help at the very start', place: 'start', seconds: 10, phrases: ['anything else'] }),
      crit({ name: 'polite', phrases: ['please'] }),
    ], call);
    expect(r.results.map((x) => [x.name, x.passed])).toEqual([['greets', true], ['offers help', true], ['offers help at the very start', false], ['polite', true]]);
    expect(r.results[0].note).toBe('Said "hello" at 0:01');
    expect(r.results[2].note).toBe('Not said in the first 10 seconds');
    expect(r.score).toBe(75);
  });

  it('does not let the end of a short call be the whole call', () => {
    const short = [line('agent', 1000, 'Hello, thank you for calling.'), line('customer', 5000, 'My balance please.'), line('agent', 20000, 'It is in the app. Take care.')];
    const r = run([crit({ name: 'closes with thanks', place: 'end', seconds: 60, phrases: ['thank you'] })], short);
    expect(r.results[0]).toMatchObject({ passed: false, note: 'Not said in the last 11 seconds' });
  });

  it('fails an avoided phrase and says when it was said', () => {
    const rude = [...call, line('agent', 99000, 'Whatever, it is not my problem.')];
    const r = run([crit({ name: 'no rudeness', kind: 'avoids', phrases: ['not my problem'] })], rude);
    expect(r.results[0]).toMatchObject({ passed: false, note: 'Said "not my problem" at 1:39' });
    expect(run([crit({ name: 'no rudeness', kind: 'avoids', phrases: ['not my problem'] })], call).score).toBe(100);
  });

  it('reads the talk measures', () => {
    const talky = [line('agent', 0, 'a', 9000), line('customer', 9500, 'b', 10000)];
    expect(run([crit({ kind: 'talk_share', min: 25, max: 70 })], talky).results[0]).toMatchObject({ passed: false, note: 'Agent spoke 95% of the time' });
    expect(run([crit({ kind: 'talk_share', min: null, max: 99 })], talky).results[0].passed).toBe(true);
    const gaps = [line('agent', 0, 'a'), line('customer', 10000, 'b'), line('agent', 20000, 'c')];
    expect(run([crit({ kind: 'silences', max: 1 })], gaps).results[0]).toMatchObject({ passed: false, note: '2 long silences' });
    const over = [line('agent', 0, 'a', 5000), line('customer', 1000, 'b', 4000)];
    expect(run([crit({ kind: 'overlaps', max: 0 })], over).results[0]).toMatchObject({ passed: false, note: '1 time talking over each other' });
  });

  it('weighs criteria, and scores nothing without a scorecard', () => {
    const r = run([crit({ name: 'heavy', phrases: ['xyz'], weight: 30 }), crit({ name: 'light', phrases: ['please'], weight: 10 })], call);
    expect(r.score).toBe(25);
    expect(run([], call).score).toBe(0);
  });

  it('gives the starter scorecard a good call a high score', () => {
    expect(run(STARTER_CRITERIA, call).score).toBeGreaterThanOrEqual(80);
    expect(STARTER_CRITERIA.reduce((n, c) => n + c.weight, 0)).toBe(90);
  });
});

describe('the customer\'s mood', () => {
  const said = (text: string) => [line('customer', 0, text)];
  it.each([
    ['Thank you, that was very helpful and I am happy.', 'positive'],
    ['This is the worst service, I am very upset.', 'negative'],
    ['बहुत बकवास सर्विस है, मैं बहुत नाराज़ हूँ', 'negative'],
    ['बहुत बढ़िया, मैं संतुष्ट हूँ', 'positive'],
    ['I want to know my balance.', 'neutral'],
  ])('%s is %s', (text, want) => expect(customerMood(said(text)).sentiment).toBe(want));
  it('reads the customer only', () => {
    expect(customerMood([line('agent', 0, 'I am sorry you are upset and frustrated')]).sentiment).toBe('neutral');
  });
});
