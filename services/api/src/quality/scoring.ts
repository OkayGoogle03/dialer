import type { QaCriterion, QaResult, Sentiment, TalkMeasures } from '@dialer/shared-types';
import { usesPhrase } from '../transcription/analysis';

/*
 * Scoring a call against a company's scorecard, from the saved words and the talk measures. Pure: no database. It follows the words
 * a scorecard lists, not their meaning, so it can miss a way of saying something and cannot tell sarcasm.
 */

export interface ScoredLine { speaker: string; startMs: number; endMs: number; text: string }

const START_SECONDS = 30;
const END_SECONDS = 60;
const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;

/** One criterion against one call. */
function check(c: QaCriterion, lines: ScoredLine[], m: TalkMeasures): { passed: boolean; note: string } {
  const agent = lines.filter((l) => l.speaker === 'agent');
  const callEnd = Math.max(0, ...lines.map((l) => l.endMs));
  const says = (l: ScoredLine) => c.phrases.find((p) => usesPhrase(l.text, p));
  switch (c.kind) {
    case 'says': {
      // the start and the end of a short call are not the whole call: each window is at most half of it
      const window = Math.min((c.seconds ?? (c.place === 'end' ? END_SECONDS : START_SECONDS)) * 1000, callEnd / 2);
      const from = c.place === 'end' ? callEnd - window : 0;
      const to = c.place === 'start' ? window : Infinity;
      const hit = agent.filter((l) => l.startMs >= from && l.startMs <= to).map((l) => ({ l, p: says(l) })).find((x) => x.p);
      const where = c.place === 'any' ? '' : ` in the ${c.place === 'start' ? 'first' : 'last'} ${Math.round(window / 1000)} seconds`;
      return hit ? { passed: true, note: `Said "${hit.p}" at ${mmss(hit.l.startMs)}` } : { passed: false, note: `Not said${where}` };
    }
    case 'avoids': {
      const hit = agent.map((l) => ({ l, p: says(l) })).find((x) => x.p);
      return hit ? { passed: false, note: `Said "${hit.p}" at ${mmss(hit.l.startMs)}` } : { passed: true, note: 'Not said' };
    }
    case 'talk_share': {
      const all = m.agentTalkMs + m.customerTalkMs;
      const share = all ? Math.round((m.agentTalkMs / all) * 100) : 0;
      const ok = (c.min === null || share >= c.min) && (c.max === null || share <= c.max);
      return { passed: ok, note: `Agent spoke ${share}% of the time` };
    }
    case 'silences': return { passed: m.silenceCount <= (c.max ?? 0), note: `${m.silenceCount} long silence${m.silenceCount === 1 ? '' : 's'}` };
    case 'overlaps': return { passed: m.overlapCount <= (c.max ?? 0), note: `${m.overlapCount} time${m.overlapCount === 1 ? '' : 's'} talking over each other` };
  }
}

/** The score is the share of the scorecard's weight the call earned, 0 to 100. */
export function scoreCall(criteria: QaCriterion[], lines: ScoredLine[], m: TalkMeasures): { score: number; results: QaResult[] } {
  const results = criteria.map((c): QaResult => ({ name: c.name, kind: c.kind, weight: c.weight, ...check(c, lines, m) }));
  const total = results.reduce((n, r) => n + r.weight, 0);
  const earned = results.reduce((n, r) => n + (r.passed ? r.weight : 0), 0);
  return { score: total ? Math.round((earned / total) * 100) : 0, results };
}

const POSITIVE = ['thank you so much', 'thanks a lot', 'very good', 'very helpful', 'great', 'perfect', 'excellent', 'wonderful', 'awesome', 'happy', 'satisfied', 'appreciate', 'resolved', 'well done',
  'बहुत अच्छा', 'बढ़िया', 'शानदार', 'खुश', 'संतुष्ट', 'शुक्रिया', 'बहुत बहुत धन्यवाद', 'बहुत मदद'];
const NEGATIVE = ['angry', 'upset', 'frustrated', 'worst', 'terrible', 'useless', 'cheated', 'unacceptable', 'disappointed', 'pathetic', 'fed up', 'harassed', 'waste of', 'very bad', 'not happy', 'not satisfied', 'nobody helps', 'no one helps',
  'गुस्सा', 'नाराज़', 'नाराज', 'बेकार', 'बकवास', 'परेशान', 'बहुत बुरा', 'तंग आ', 'धोखा', 'शिकायत'];

/**
 * The customer's mood from their own words: more of the positive list is positive, more of the negative list is negative, otherwise
 * neutral. A short list of words, English and Hindi, not an understanding of the call.
 */
export function customerMood(lines: ScoredLine[]): { sentiment: Sentiment; positive: number; negative: number } {
  const said = lines.filter((l) => l.speaker === 'customer');
  const count = (list: string[]) => said.reduce((n, l) => n + list.filter((p) => usesPhrase(l.text, p)).length, 0);
  const positive = count(POSITIVE);
  const negative = count(NEGATIVE);
  return { sentiment: positive > negative ? 'positive' : negative > positive ? 'negative' : 'neutral', positive, negative };
}

const S = (name: string, kind: QaCriterion['kind'], weight: number, rest: Partial<QaCriterion> = {}): QaCriterion =>
  ({ name, kind, phrases: [], place: 'any', seconds: null, min: null, max: null, weight, ...rest });

/** A scorecard to start from; each can be changed or removed. */
export const STARTER_CRITERIA: QaCriterion[] = [
  S('Greets the customer', 'says', 10, { place: 'start', seconds: 30, phrases: ['hello', 'hi', 'good morning', 'good afternoon', 'good evening', 'namaste', 'thank you for calling', 'नमस्ते', 'नमस्कार', 'धन्यवाद कॉल', 'हेलो'] }),
  S('Uses polite words', 'says', 10, { phrases: ['please', 'thank you', 'sorry', 'kindly', 'कृपया', 'धन्यवाद', 'क्षमा', 'माफ़ कीजिए', 'माफ करें'] }),
  S('Offers more help at the end', 'says', 10, { place: 'end', seconds: 60, phrases: ['anything else', 'any other help', 'help you with anything', 'और कोई', 'कुछ और', 'और किसी'] }),
  S('Closes with thanks', 'says', 10, { place: 'end', seconds: 60, phrases: ['thank you', 'thanks', 'have a good day', 'धन्यवाद', 'शुक्रिया'] }),
  S('Avoids rude or dismissive words', 'avoids', 20, { phrases: ['shut up', 'stupid', 'idiot', 'not my problem', 'i do not care', "i don't care", 'whatever', 'चुप रहिए', 'बेवकूफ', 'मेरी समस्या नहीं', 'मुझे कोई फर्क नहीं'] }),
  S('Talks a fair share of the call', 'talk_share', 10, { min: 25, max: 70 }),
  S('Few long silences', 'silences', 10, { max: 2 }),
  S('Rarely talks over the customer', 'overlaps', 10, { max: 2 }),
];
