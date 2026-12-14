import type { SuggestedReplyView } from '@dialer/shared-types';
import { saysPhrase, Speaker } from './core';

/** A topic's word may be written "card + lost": every part must be in the sentence, in any order. Returns the parts, or none. */
const partsSaid = (text: string, word: string) => {
  const parts = word.split('+').map((p) => p.trim()).filter(Boolean);
  return parts.every((p) => saysPhrase(text, p)) ? parts : [];
};
/** How much of the sentence a topic's words cover, each different word counted once. */
const covered = (text: string, words: string[]) =>
  [...new Set(words.flatMap((w) => partsSaid(text, w)).flatMap((p) => p.toLowerCase().split(/\s+/)))].reduce((sum, w) => sum + w.length, 0);

/** Words that make a sentence a question or a complaint even when it was not punctuated as one. */
const ASKING = ['what', 'why', 'how', 'when', 'where', 'which', 'can you', 'can i', 'could you', 'will you', 'is it', 'do you', 'problem', 'issue', 'complaint', 'not working', 'not received', 'i want', 'i need', 'help me', 'please help', 'चाहिए',
  'क्या', 'क्यों', 'कैसे', 'कब', 'कहाँ', 'कहां', 'कितना', 'कितने', 'समस्या', 'दिक्कत', 'परेशानी', 'शिकायत', 'प्रॉब्लम'];
export const isAsking = (text: string) => /[?？]/.test(text) || ASKING.some((w) => saysPhrase(text, w));

/** More topics than this at once is too much to read while talking. */
const MAX_SHOWN = 2;

export interface Suggestion { said: string; topics: SuggestedReplyView[] }

/**
 * What to offer the agent: replies for the newest thing the customer said that needs an answer. A sentence that uses a topic's words
 * brings up that topic; another question or complaint brings up the topics without words. Ordinary talk ("okay", "thank you")
 * leaves the last suggestion where it is, so it does not vanish while the agent is reading it.
 */
export function suggest(lines: { speaker: Speaker; text: string }[], topics: SuggestedReplyView[]): Suggestion | null {
  const general = topics.filter((t) => !t.words.length);
  for (let i = lines.length - 1; i >= 0; i--) {
    const { speaker, text } = lines[i];
    if (speaker !== 'customer') continue;
    // the topic that covers more of the sentence comes first: "without my knowledge" says more than "card"
    const matched = topics.map((t) => ({ t, n: covered(text, t.words) })).filter((m) => m.n)
      .sort((a, b) => b.n - a.n).map((m) => m.t);
    const found = matched.length ? matched : isAsking(text) ? general : [];
    if (found.length) return { said: text, topics: found.slice(0, MAX_SHOWN) };
  }
  return null;
}
