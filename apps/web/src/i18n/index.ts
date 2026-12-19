import { hi } from './hi';

export type Language = 'en' | 'hi';
const KEY = 'dialer.language';

const read = (): Language => {
  try { return localStorage.getItem(KEY) === 'hi' ? 'hi' : 'en'; } catch { return 'en'; }
};
/** The language of this page load. It changes only by reloading, so every screen is drawn in one language. */
export const language: Language = read();

if (typeof document !== 'undefined') document.documentElement.lang = language;

const dictionaries: Record<Language, Record<string, string>> = { en: {}, hi };

/** Fills `{name}` places in a sentence. A place with no value is left as written. */
export function fill(text: string, vars?: Record<string, string | number>): string {
  return vars ? text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : text;
}

/** The text in the given language, or the English text when there is no translation for it. */
export function translate(lang: Language, text: string, vars?: Record<string, string | number>): string {
  return fill(dictionaries[lang][text] ?? text, vars);
}

/** Translates the English text written in the code. Anything without a translation stays in English. */
export const t = (text: string, vars?: Record<string, string | number>): string => translate(language, text, vars);

/** Remembers the language on this device and reloads, so the whole screen is drawn again in it. */
export function rememberLanguage(lang: Language, reload = true) {
  try { localStorage.setItem(KEY, lang); } catch { /* private mode: the choice then lasts only on the server */ }
  if (reload && lang !== language) window.location.reload();
}

export const languageNames: Record<Language, string> = { en: 'English', hi: 'हिन्दी' };

/** The English plural ending. Other languages here keep the same word, so they get nothing. */
export const plural = (n: number): string => (language === 'en' && n !== 1 ? 's' : '');
