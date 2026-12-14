import { describe, expect, it } from 'vitest';
import { before, calledAbout, exchanges, isAsking, remember, Suggestion, suggest } from './suggest';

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
    expect(names([customer('Refund please.'), agent('Sure.'), customer('When will the office open?')])).toEqual(['Refund', 'Other']);
    expect(names([customer('मेरा नेट क्यों बंद है')])).toEqual(['Other']);
    expect(suggest([customer('When will it open?')], topics.slice(0, 2))).toBeNull();
    expect(isAsking('Fine, thanks.')).toBe(false);
  });
});

describe('following the conversation', () => {
  const kyc = { id: 'KYC', topic: 'KYC', words: ['KYC'], replies: ['Let me check your KYC.', '> Your KYC is complete.'] };
  const other = { id: 'Other', topic: 'Other', words: [], replies: ['Tell me more.', '> Thank you for waiting.'] };
  const end = { id: 'End', topic: 'End', words: ['nothing else'], replies: ['Have a good day.'] };
  const set = [kyc, other, end];
  const ask = customer('मुझे अपने KYC status के बारे में जानकारी चाहिए थी.');
  const checking = agent('मैं आपका KYC स्टेटस चेक करता हूँ। कृपया थोड़ा इंतज़ार कीजिए।');
  const read = (...lines: ReturnType<typeof customer | typeof agent>[]) => suggest(lines, set);

  it('keeps lines for after the check until the agent says they are checking', () => {
    expect(read(ask)).toMatchObject({ next: false, topics: [{ topic: 'KYC', replies: ['Let me check your KYC.'] }] });
    expect(read(ask, checking)).toMatchObject({ next: true, topics: [{ topic: 'KYC', replies: ['Your KYC is complete.'] }] });
    expect(read(ask, checking, customer('हां और मैं इंतज़ार कर सकता हूं आप hold में रख सकते हो.'))?.next).toBe(true);
  });
  it('takes a further question to be about the topic just spoken of, and answers it before moving on', () => {
    const more = read(ask, checking, customer('कब तक होगा?'));
    expect(more?.said).toBe('कब तक होगा?');
    expect(more?.next).toBe(false);
    expect(more?.topics.map((t) => t.topic)).toEqual(['KYC', 'Other']);
  });
  it('forgets a topic after two more of the customer’s turns', () => {
    const lines = [ask, agent('Sure.'), customer('Okay.'), agent('Yes.'), customer('Fine then.'), agent('Yes.'), customer('When do you open?')];
    expect(suggest(lines, set)?.topics.map((t) => t.topic)).toEqual(['Other']);
  });
  it('moves to the new topic the customer names', () => {
    expect(read(ask, checking, customer('Nothing else, thank you.'))?.topics.map((t) => t.topic)).toEqual(['End']);
  });
  it('takes the topic from the agent’s own words when the customer’s were not caught', () => {
    expect(read(customer('मुझे कुछ जानकारी चाहिए'), checking)).toMatchObject({ next: true, topics: [{ topic: 'KYC' }] });
    expect(read(checking)).toMatchObject({ said: '', next: true });
  });
  it('reads sentences said in a row as one', () => {
    const lost = [{ id: 'Lost', topic: 'Lost', words: ['card + lost'], replies: ['I will block it.'] }];
    expect(suggest([customer('My card.'), customer('I lost it.')], lost)?.said).toBe('My card. I lost it.');
  });
});

describe('call summary', () => {
  it('pairs what the customer asked with what the agent answered, leaving out small talk', () => {
    const lines = [agent('Hello, how can I help?'), customer('I want to know my KYC status.'), agent('Let me check.'), customer('Yes, sure.'), agent('It is complete.'), customer('Yes, I can wait on the line.'), agent('Thank you.'), customer('When will the card come?')];
    expect(exchanges(lines).map(({ asked, replied }) => [asked, replied])).toEqual([
      ['I want to know my KYC status.', 'Let me check. It is complete. Thank you.'],
      ['When will the card come?', ''],
    ]);
    expect(calledAbout(lines, [{ id: 'KYC', topic: 'KYC', words: ['KYC'], replies: ['x'] }])).toEqual(['KYC']);
  });
});

describe('earlier suggestions', () => {
  const offer = (id: string, next = false, said = id): Suggestion => ({ said, next, topics: [{ id, topic: id, words: [], replies: ['x'] }] });
  const shown = (list: Suggestion[]) => list.map((s) => `${s.said}:${s.next}`);

  it('keeps the last three, oldest first, each matter and stage once', () => {
    const offers = [offer('KYC'), offer('Card'), offer('Loan'), offer('KYC', true), offer('Card', false, 'said again')];
    const seen = offers.reduce(remember, [] as Suggestion[]);
    expect(shown(seen)).toEqual(['Loan:false', 'KYC:true', 'said again:false']);
    expect(shown(before(seen, offers[4]))).toEqual(['Loan:false', 'KYC:true']);
    // one still being heard is not among them yet: still only two above it
    expect(shown(before(seen, offer('ATM')))).toEqual(['KYC:true', 'said again:false']);
  });
});

describe('reading the turns before together', () => {
  const topic = (id: string, words: string[]) => ({ id, topic: id, words, replies: [`About ${id}.`] });
  const set = [topic('Card limit', ['limit']), topic('Charges', ['charges', 'fees']), topic('KYC', ['KYC']), topic('Other', [])];
  const names = (...lines: ReturnType<typeof customer | typeof agent>[]) => suggest(lines, set)?.topics.map((t) => t.topic);
  const fees = customer('Why have these fees been taken?');

  it('keeps the matter being talked about beside a new one that carries on from it', () => {
    expect(names(fees, agent('It is for your transfers.'), customer('So what is the limit?'))).toEqual(['Card limit', 'Charges']);
    expect(names(customer('What is my limit?'))).toEqual(['Card limit']);
  });
  it('answers a question that names nothing from what either side was talking about', () => {
    expect(names(customer('Hello, I have a doubt.'), agent('Is it about your KYC?'), customer('How long will it take?'))).toEqual(['KYC', 'Other']);
    // the customer's own matter outweighs one the agent mentioned
    expect(names(fees, agent('Your KYC is fine.'), customer('How long will it take?'))).toEqual(['Charges', 'Other']);
  });
  it('lets go of what is more than five turns back', () => {
    const chat = [agent('One.'), customer('Yes.'), agent('Two.'), customer('Yes.'), agent('Three.')];
    expect(names(fees, ...chat, customer('When do you open?'))).toEqual(['Other']);
  });
});
