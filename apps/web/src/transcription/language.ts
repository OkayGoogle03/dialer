import { t } from '../i18n';
/*
 * Which language a sentence is in, so the agent is offered replies in the one the customer is speaking and never a mix. Three are
 * told apart by script and words: English; Hindi, in Devanagari; and Hinglish, the two mixed (the transcript writes its Hindi in
 * Devanagari and its English in Latin letters) or Hindi typed in Latin letters.
 */
export type Lang = 'en' | 'hi' | 'hinglish';
export const LANG_NAME: Record<Lang, string> = { en: t('English'), hi: t('Hindi'), hinglish: t('Hinglish') };

/** Banking short forms are used as they are in Hindi too, so they do not make a sentence a mix. */
const SHORT_FORMS = new Set(['kyc', 'upi', 'atm', 'otp', 'pin', 'cvv', 'pan', 'emi', 'fd', 'rd', 'ifsc', 'neft', 'imps', 'rtgs', 'sms', 'id']);
/** Common Hindi words as they are written in Latin letters. None of them is also everyday English. */
const ROMAN_HINDI = new Set(['aap', 'aapka', 'aapki', 'aapke', 'aapko', 'hai', 'hain', 'hoon', 'kripya', 'kijiye', 'karta', 'karti', 'karein', 'kar', 'nahi', 'nahin', 'mera', 'meri', 'mujhe', 'kya', 'raha', 'rahi', 'gaya', 'gayi', 'chahiye', 'sakta', 'sakti', 'sakte', 'dijiye', 'liye', 'aur', 'abhi', 'koi', 'ke', 'ki', 'ka', 'ko', 'se', 'mein', 'ji', 'ho', 'ye', 'bataiye', 'batata', 'aapne', 'baat', 'kho', 'karna', 'karne', 'sahi', 'apne', 'apna']);

export function languageOf(text: string): Lang {
  const latin = text.toLowerCase().match(/[a-z]+/g) ?? [];
  if (/\p{Script=Devanagari}/u.test(text)) return latin.filter((w) => w.length > 1 && !SHORT_FORMS.has(w)).length >= 2 ? 'hinglish' : 'hi';
  return new Set(latin.filter((w) => ROMAN_HINDI.has(w))).size >= 2 ? 'hinglish' : 'en';
}

/** Too little to tell a language by: "yes", "okay sure". */
const TELLING = 3;
/** The language the customer is speaking now: that of their latest sentence long enough to tell. */
export function spokenNow(sentences: string[]): Lang {
  const long = [...sentences].reverse().find((s) => s.trim().split(/\s+/).length >= TELLING);
  return languageOf(long ?? sentences.join(' '));
}

/** What to offer when a topic has nothing in the wanted language. */
const NEAREST: Record<Lang, Lang[]> = { en: ['en', 'hinglish', 'hi'], hi: ['hi', 'hinglish', 'en'], hinglish: ['hinglish', 'hi', 'en'] };
/** The replies of one language only: the customer's, or the nearest the topic has. */
export function inLanguage(replies: string[], lang: Lang): string[] {
  for (const l of NEAREST[lang]) {
    const found = replies.filter((r) => languageOf(r) === l);
    if (found.length) return found;
  }
  return replies;
}
