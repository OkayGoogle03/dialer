import { describe, expect, it } from 'vitest';
import { isAsking, suggest } from './suggest';

const topic = (topic: string, words: string[]) => ({ id: topic, topic, words, replies: [`about ${topic}`] });
const topics = [topic('Refund', ['refund', 'रिफंड', 'money back']), topic('Card', ['card', 'block']), topic('Other', [])];
const customer = (text: string) => ({ speaker: 'customer' as const, text });
const agent = (text: string) => ({ speaker: 'agent' as const, text });
const names = (lines: ReturnType<typeof customer | typeof agent>[]) => suggest(lines, topics)?.topics.map((t) => t.topic) ?? null;

describe('suggested replies', () => {
  it('offers the topic whose words the customer used, whole words only', () => {
    expect(names([customer('I want my money back.')])).toEqual(['Refund']);
    expect(names([customer('मुझे रिफंड चाहिए')])).toEqual(['Refund']);
    expect(names([customer('The cardboard box arrived.')])).toBeNull();
  });
  it('ignores what the agent says, and keeps the suggestion through ordinary talk', () => {
    expect(names([agent('Do you want a refund?')])).toBeNull();
    expect(suggest([customer('Block my card.'), agent('Sure.'), customer('Okay thank you.')], topics)?.said).toBe('Block my card.');
  });
  it('finds words joined with + wherever they are in the sentence', () => {
    const lost = [topic('Lost', ['card + lost'])];
    expect(suggest([customer('My card got lost yesterday.')], lost)?.topics).toHaveLength(1);
    expect(suggest([customer('I lost my way.')], lost)).toBeNull();
  });
  it('offers two topics at most, the better match first', () => {
    expect(names([customer('Block my card and refund me.')])).toEqual(['Card', 'Refund']);
  });
  it('offers the general replies for a question or complaint nothing else covers', () => {
    expect(names([customer('Refund please.'), customer('When will the office open?')])).toEqual(['Other']);
    expect(names([customer('मेरा नेट क्यों बंद है')])).toEqual(['Other']);
    expect(suggest([customer('When will it open?')], topics.slice(0, 2))).toBeNull();
    expect(isAsking('Fine, thanks.')).toBe(false);
  });
});
