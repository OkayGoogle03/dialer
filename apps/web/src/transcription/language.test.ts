import { describe, expect, it } from 'vitest';
import { inLanguage, languageOf, spokenNow } from './language';
import { suggest } from './suggest';
import { STARTER_REPLIES } from '../pages/starterReplies';

describe("the customer's language", () => {
  it.each([
    ['I want to know my account balance.', 'en'],
    ['मेरा कार्ड खो गया है', 'hi'],
    ['मुझे अपने KYC के बारे में पूछना था', 'hi'],
    ['मेरा KYC status check करना है', 'hinglish'],
    ['Mera card kho gaya hai, kya karu?', 'hinglish'],
  ])('%s', (text, lang) => expect(languageOf(text)).toBe(lang));

  it('is taken from the latest sentence long enough to tell', () => {
    expect(spokenNow(['मेरा कार्ड खो गया है', 'okay thanks'])).toBe('hi');
    expect(spokenNow(['मेरा कार्ड खो गया है', 'Can you block it please?'])).toBe('en');
  });

  it('gives the nearest a topic has when it has nothing in that language', () => {
    expect(inLanguage(['Please wait.', 'कृपया प्रतीक्षा करें।'], 'hinglish')).toEqual(['कृपया प्रतीक्षा करें।']);
  });

  const topics = STARTER_REPLIES.map((s) => ({ id: s.topic, ...s }));
  it.each([
    ['I lost my debit card, please block it.', 'en'],
    ['मेरा कार्ड खो गया है', 'hi'],
    ['मेरा debit card lost हो गया है', 'hinglish'],
  ])('offers only replies in that language for "%s"', (text, lang) => {
    const offered = suggest([{ speaker: 'customer', text }], topics)!.topics.flatMap((t) => t.replies);
    expect(offered.length).toBeGreaterThan(1);
    for (const reply of offered) expect(languageOf(reply)).toBe(lang);
  });
});
