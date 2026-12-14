import { describe, expect, it } from 'vitest';
import { languageOf } from '../transcription/language';
import { repliesNext, repliesNow, suggest } from '../transcription/suggest';
import { READY_SETS } from './readySets';

const set = (value: string) => READY_SETS.find((s) => s.value === value)!.topics.map((t) => ({ id: t.topic, ...t })).sort((a, b) => a.topic.localeCompare(b.topic));
const first = (value: string, text: string) => suggest([{ speaker: 'customer', text }], set(value))?.topics[0]?.topic;

const CALLS: [string, string, string][] = [
  ['insurance', 'What is my claim status?', 'Claim status'],
  ['insurance', 'मेरा क्लेम कब पास होगा?', 'Claim status'],
  ['insurance', 'I want to file a claim.', 'Making a new claim'],
  ['insurance', 'My father is admitted in hospital, is it cashless?', 'Hospital or cashless treatment'],
  ['insurance', 'मेरी गाड़ी का एक्सीडेंट हो गया है', 'Accident or vehicle damage'],
  ['insurance', 'When is my premium due?', 'Premium payment or due date'],
  ['insurance', 'My policy has lapsed.', 'Lapsed policy or revival'],
  ['insurance', 'I want to surrender my policy.', 'Cancel or surrender a policy'],
  ['insurance', 'Please send me my policy document.', 'Policy document or receipt'],
  ['insurance', 'I want to buy health insurance.', 'New policy or quote'],
  ['insurance', 'Let me talk to your manager.', 'Wants a manager or another person'],
  ['shop', 'Where is my order?', 'Order status'],
  ['shop', 'मेरा ऑर्डर अभी तक नहीं आया', 'Order status'],
  ['shop', 'It shows delivered but I have not received it.', 'Marked delivered but not received'],
  ['shop', 'I received a damaged product.', 'Damaged, wrong or missing item'],
  ['shop', 'I want to return this, it does not fit.', 'Return or exchange'],
  ['shop', 'I cancelled the order, where is my refund?', 'Order refund'],
  ['shop', 'Please cancel my order.', 'Cancel an order'],
  ['shop', 'I want to change the delivery address.', 'Change delivery address or time'],
  ['shop', 'Money deducted but order not placed.', 'Payment taken but no order'],
  ['shop', 'My coupon did not work.', 'Offer, coupon or cashback'],
  ['shop', 'When will the technician come for installation?', 'Warranty, installation or repair'],
  ['shop', 'I forgot my password.', 'Account or login'],
];

describe('ready-made reply sets', () => {
  it.each(CALLS)('%s: %s', (value, text, topic) => expect(first(value, text)).toBe(topic));

  it.each(READY_SETS.map((s) => [s.label, s.topics] as const))('%s: fits the limits and says each reply in all three languages', (_, topics) => {
    expect(new Set(topics.map((t) => t.topic)).size).toBe(topics.length);
    for (const t of topics) {
      expect(t.words.length).toBeLessThanOrEqual(60);
      expect(t.replies.length).toBeLessThanOrEqual(36);
      for (const list of [repliesNow(t.replies), repliesNext(t.replies)]) {
        expect(list.length % 3).toBe(0);
        list.forEach((reply, i) => expect([reply, languageOf(reply)]).toEqual([reply, (['en', 'hi', 'hinglish'] as const)[i % 3]]));
      }
      for (const reply of t.replies) {
        expect(reply.length).toBeLessThanOrEqual(300);
        if (/\p{Script=Devanagari}/u.test(reply)) expect(reply).not.toMatch(/[A-Za-z]/);
        expect(reply).not.toMatch(/₹|\brupees?\b|\d+\s*(working\s+)?(days?|hours?|din|ghante|दिन|घंटे)/i);
      }
    }
  });

  it('can all be added to one company', () => {
    expect(new Set(READY_SETS.flatMap((s) => s.topics.map((t) => t.topic))).size).toBeLessThanOrEqual(100);
  });
});
