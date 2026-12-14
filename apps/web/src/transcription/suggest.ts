import type { SuggestedReplyView } from '@dialer/shared-types';
import { saysPhrase, Speaker } from './core';
import { inLanguage, spokenNow } from './language';

/** A topic's word may be written "card + lost": every part must be in the sentence, in any order. Returns the parts, or none. */
const partsSaid = (text: string, word: string) => {
  const parts = word.split('+').map((p) => p.trim()).filter(Boolean);
  return parts.every((p) => saysPhrase(text, p)) ? parts : [];
};
/** How much of the sentence a topic's words cover, each different word counted once. */
const covered = (text: string, words: string[]) =>
  [...new Set(words.flatMap((w) => partsSaid(text, w)).flatMap((p) => p.toLowerCase().split(/\s+/)))].reduce((sum, w) => sum + w.length, 0);
/** The topics whose words are in the text. The one that covers more of it comes first: "without my knowledge" says more than "card". */
export const topicsIn = (text: string, topics: SuggestedReplyView[]) =>
  topics.map((t) => ({ t, n: covered(text, t.words) })).filter((m) => m.n).sort((a, b) => b.n - a.n).map((m) => m.t);

/** Words that make a sentence a question or a complaint even when it was not punctuated as one. */
const ASKING = ['what', 'why', 'how', 'when', 'where', 'which', 'can you', 'can i', 'could you', 'will you', 'is it', 'do you', 'problem', 'issue', 'complaint', 'not working', 'not received', 'i want', 'i need', 'help me', 'please help', 'चाहिए',
  'क्या', 'क्यों', 'कैसे', 'कब', 'कहाँ', 'कहां', 'कितना', 'कितने', 'समस्या', 'दिक्कत', 'परेशानी', 'शिकायत', 'प्रॉब्लम'];
export const isAsking = (text: string) => /[?？]/.test(text) || ASKING.some((w) => saysPhrase(text, w));

/** What an agent says on going to look something up. After it, the useful line is the one that follows the check. */
const CHECKING = ['let me check', 'i will check', "i'll check", 'let me see', 'let me look', 'checking', 'please hold', 'please wait', 'hold on', 'one moment', 'one minute', 'a moment', 'short hold', 'on hold', 'bear with me',
  'चेक करता', 'चेक करती', 'देखकर', 'line पर बने', 'लाइन पर बने', 'चेक कर रहा', 'चेक कर रही', 'चेक करके', 'check करता', 'check करती', 'check कर रहा', 'check कर रही', 'check करके', 'देखता', 'देखती', 'देख रहा', 'देख रही', 'इंतज़ार', 'इंतजार', 'होल्ड', 'hold', 'रुकिए', 'एक मिनट'];
export const isChecking = (text: string) => CHECKING.some((w) => saysPhrase(text, w));

/** A reply written with ">" in front is for after the agent has checked. */
export const NEXT_MARK = '>';
export const repliesNow = (replies: string[]) => replies.filter((r) => !r.startsWith(NEXT_MARK));
export const repliesNext = (replies: string[]) => replies.filter((r) => r.startsWith(NEXT_MARK)).map((r) => r.slice(NEXT_MARK.length).trim());

export interface Said { speaker: Speaker; text: string; startMs?: number }
export interface Turn { speaker: Speaker; text: string; startMs: number }

/** Sentences of one speaker said in a row are one turn, so "my card" and "is lost" are read together. A long break starts a new one. */
export function turns(lines: Said[]): Turn[] {
  const out: (Turn & { last: number })[] = [];
  for (const { speaker, text, startMs = 0 } of lines) {
    const open = out[out.length - 1];
    if (open && open.speaker === speaker && startMs - open.last <= 15_000) { open.text += ` ${text}`; open.last = startMs; }
    else out.push({ speaker, text, startMs, last: startMs });
  }
  return out;
}

/** More topics than this at once is too much to read while talking. */
const MAX_SHOWN = 2;
/** Turns of both sides read with the one being answered: this many just before it. */
const CONTEXT = 5;

/** Words that carry on from what was being talked about: "so what is the limit?", "और उसके लिए?" */
const REFERS_BACK = /^\s*(तो|और|फिर|अच्छा|लेकिन|then|so|and|but|okay|ok)(?![\p{L}\p{M}])|(?<![\p{L}\p{M}])(इसका|इसके|इसकी|इसमें|उसका|उसके|उसकी|उसमें)(?![\p{L}\p{M}])/iu;

/** What the turns before were about, the strongest first. The customer's words count double the agent's, and newer turns more. */
function talkedAbout(before: Turn[], topics: SuggestedReplyView[]): SuggestedReplyView[] {
  const weight = (t: SuggestedReplyView) => before.reduce((sum, turn, age) => sum + covered(turn.text, t.words) * (turn.speaker === 'customer' ? 2 : 1) * (age + 1), 0);
  return topics.map((t) => ({ t, n: weight(t) })).filter((m) => m.n).sort((a, b) => b.n - a.n).map((m) => m.t);
}

export interface Suggestion {
  /** what the customer said that these answer; empty when only the agent has named the matter */
  said: string;
  topics: SuggestedReplyView[];
  /** the agent has said they are checking: these are for when they have */
  next: boolean;
}

/**
 * What to offer the agent, read from the last turns of the conversation. A customer's sentence that uses a topic's words brings up
 * that topic; where two fit equally, the one already being talked about comes first, and a sentence that carries on ("so what is
 * the limit?") keeps that matter beside the new one. A question that names none is answered for what the last turns, the agent's
 * included, were about, with the general replies beside it. Once the agent has said they are checking, the lines for after the
 * check are offered. Ordinary talk ("okay", "thank you") leaves the last suggestion where it is, so it does not vanish while the
 * agent is reading it.
 */
export function suggest(lines: Said[], topics: SuggestedReplyView[]): Suggestion | null {
  const general = topics.filter((t) => !t.words.length);
  const all = turns(lines);
  let current = all.length - 1; // the turn being answered
  while (current >= 0 && !(all[current].speaker === 'customer' && (topicsIn(all[current].text, topics).length || isAsking(all[current].text)))) current--;

  let found: SuggestedReplyView[] = [];
  let question = false; // it names no topic of its own
  if (current >= 0) {
    const { text } = all[current];
    const context = talkedAbout(all.slice(Math.max(0, current - CONTEXT), current), topics);
    const matched = topicsIn(text, topics);
    const rank = (t: SuggestedReplyView) => { const i = context.indexOf(t); return i < 0 ? context.length : i; };
    found = [...matched].sort((a, b) => covered(text, b.words) - covered(text, a.words) || rank(a) - rank(b));
    if (!matched.length) { question = true; found = context.slice(0, 1); }
    else if (REFERS_BACK.test(text) && context.length && !found.slice(0, MAX_SHOWN).includes(context[0])) found = [found[0], context[0]];
  }

  // the agent going to check, after that turn
  const checks = all.slice(current + 1).filter((t) => t.speaker === 'agent' && isChecking(t.text));
  // what was not caught from the customer is often repeated by the agent: "let me check your KYC"
  if (!found.length) found = checks.flatMap((t) => topicsIn(t.text, topics)).slice(-1);
  if (current < 0 && !found.length) return null;

  const said = current >= 0 ? all[current].text : '';
  // every reply offered is in the language the customer is speaking, or the agent's when nothing of theirs was caught
  const heard = (who: Speaker) => lines.filter((l) => l.speaker === who).map((l) => l.text);
  const lang = spokenNow(heard('customer').length ? heard('customer') : heard('agent'));
  if (checks.length) {
    for (const t of [...found.slice(0, 1), ...general]) {
      const replies = inLanguage(repliesNext(t.replies), lang);
      if (replies.length) return { said, topics: [{ ...t, replies }], next: true };
    }
  }
  const shown = (question ? [...found.slice(0, 1), ...general] : found)
    .map((t) => ({ ...t, replies: inLanguage(repliesNow(t.replies), lang) })).filter((t) => t.replies.length).slice(0, MAX_SHOWN);
  return shown.length ? { said, topics: shown, next: false } : null;
}

/** The same matter at the same stage, however the sentence that brought it up has grown since. */
export const suggestionKey = (s: Suggestion) => `${s.next ? 'next' : 'now'}:${s.topics.map((t) => t.id).join()}`;
/** How many suggestions the agent sees: the current one and those just before it. */
const KEPT = 3;
/** The suggestions of this call, oldest first, each once; one that comes up again counts as the newest. */
export const remember = (list: Suggestion[], s: Suggestion) => [...list.filter((x) => suggestionKey(x) !== suggestionKey(s)), s].slice(-KEPT);
/** Those to show above the current one, oldest first. */
export const before = (seen: Suggestion[], current: Suggestion) => seen.filter((s) => suggestionKey(s) !== suggestionKey(current)).slice(-(KEPT - 1));

export interface Exchange { startMs: number; asked: string; replied: string }

/** A sentence this long is taken to say what the customer wants even when it is not put as a question. */
const TELLING_WORDS = 5;
/** A longer sentence that only agrees, or says they will wait, is not a request. */
const closing = (text: string) => /धन्यवाद|शुक्रिया|thank you|thanks/i.test(text) && !isAsking(text);
const agreeing = (text: string) => closing(text) || /^\s*(yes|yeah|ok|okay|sure|alright|fine|no problem|हां|हाँ|जी|ठीक|अच्छा)(?![\p{L}\p{M}])/iu.test(text) || isChecking(text);

/**
 * The call as what the customer asked or said they wanted, each with what the agent answered. Taken word for word from the saved
 * text: nothing is rewritten. Short acknowledgements ("yes", "okay") do not start a new one.
 */
export function exchanges(lines: Said[], topics: SuggestedReplyView[] = []): Exchange[] {
  const out: Exchange[] = [];
  for (const t of turns(lines)) {
    const last = out[out.length - 1];
    if (t.speaker === 'agent') { if (last) last.replied += (last.replied ? ' ' : '') + t.text; continue; }
    if (!isAsking(t.text) && !topicsIn(t.text, topics).length && (agreeing(t.text) || t.text.split(/\s+/).length < TELLING_WORDS)) continue;
    if (last && !last.replied) last.asked += ` ${t.text}`; // nobody answered yet: still the same request
    else out.push({ startMs: t.startMs, asked: t.text, replied: '' });
  }
  return out;
}

/** The matters the customer raised, by topic name, in the order they came up. */
export const calledAbout = (lines: Said[], topics: SuggestedReplyView[]) =>
  [...new Set(turns(lines).filter((t) => t.speaker === 'customer').flatMap((t) => topicsIn(t.text, topics).slice(0, 2).map((m) => m.topic)))];
