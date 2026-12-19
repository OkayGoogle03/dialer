import { describe, expect, it } from 'vitest';
import { findEntities, type Said } from './entities';

const say = (text: string, speaker: Said['speaker'] = 'customer', startMs = 0): Said => ({ speaker, startMs, text });
const values = (lines: Said[], kind: string) => findEntities(lines).filter((e) => e.kind === kind).map((e) => e.value);

describe('things found in a call', () => {
  it('finds phone numbers however they are written, and each once', () => {
    expect(values([say('call me on 98100 00000'), say('my number is +91 98765-43210', 'customer', 5), say('98100 00000 again', 'agent', 9)], 'phone')).toEqual(['9810000000', '9876543210']);
    expect(values([say('९८१०००००००')], 'phone')).toEqual(['9810000000']); // Hindi digits
    expect(values([say('my pin is 123456 and the year is 2026')], 'phone')).toEqual([]);
  });
  it('finds amounts before or after the word', () => {
    expect(values([say('the bill is Rs. 5,000 and I paid 1200 rupees, then ₹2.5 lakh later')], 'amount')).toEqual(['Rs. 5,000', '₹2.5 lakh', '1200 rupees']);
    expect(values([say('सात सौ रुपये'), say('500 रुपये')], 'amount')).toEqual(['500 रुपये']);
  });
  it('finds dates written as numbers, with a month name, or as a day', () => {
    expect(values([say('on 12/01/2027 or 3rd March 2027 or March 5, and also tomorrow, not today?')], 'date')).toEqual(['12/01/2027', '3rd March 2027', 'March 5', 'tomorrow', 'today']);
    expect(values([say('कल बात करते हैं')], 'date')).toEqual(['कल']);
    expect(values([say('version 2.1.3 of the app')], 'date')).toEqual([]);
  });
  it('finds e-mail addresses and keeps them out of the other kinds', () => {
    const found = findEntities([say('write to rahul.k+shop@example.co.in please')]);
    expect(found).toEqual([expect.objectContaining({ kind: 'email', value: 'rahul.k+shop@example.co.in' })]);
  });
  it('finds order, ticket and policy numbers, but only when they contain a digit', () => {
    expect(values([say('my order number is ab-4821 and ticket id TK99231'), say('the order is delayed', 'agent', 3), say('policy number 7788123456')], 'reference')).toEqual(['AB-4821', 'TK99231']);
  });
  it('says who said it and when, in the order of the call', () => {
    const found = findEntities([say('ring 9810000000', 'agent', 9000), say('order number 5521A', 'customer', 2000)]);
    expect(found.map((e) => [e.kind, e.speaker, e.startMs])).toEqual([['reference', 'customer', 2000], ['phone', 'agent', 9000]]);
  });
  it('finds nothing in plain talk', () => {
    expect(findEntities([say('hello, how can I help you today?'.replace('today', 'now')), say('thank you very much')])).toEqual([]);
  });
});
