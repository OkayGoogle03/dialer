/*
 * The call for each side: every thing the customer asked or raised, and what the agent answered to each, numbered alike. Put
 * together by rules from the saved words, so it quotes rather than rephrases. No AI.
 */
import type { SuggestedReplyView } from '@dialer/shared-types';
import { calledAbout, exchanges, isAsking, isChecking, Said } from './suggest';
import { tones } from './tone';

const quote = (text: string, max: number) => {
  const words = text.trim().replace(/[\s.!।]+$/, '').split(/\s+/);
  return `“${words.slice(0, max).join(' ')}${words.length > max ? '…' : ''}”`;
};
const sentences = (text: string) => text.split(/(?<=[.?!।？])\s+/).map((s) => s.trim()).filter(Boolean);
const isQuestion = (s: string) => /[?？]$/.test(s);

/** What the customer wanted to know in this turn: its questions, or all of it when none was put as one. */
const theQuestion = (asked: string) => sentences(asked).filter(isQuestion).join(' ') || asked;

/** Thanks, greetings and "please wait" carry no answer. */
const POLITE = /धन्यवाद|शुक्रिया|thank you|thanks|^(hello|हेलो|नमस्ते)/i;
const answerIn = (replied: string) => sentences(replied)
  .filter((s) => !isQuestion(s) && !isChecking(s) && !POLITE.test(s) && s.split(/\s+/).length >= 4)
  .join(' ');

const wordsOf = (text: string) => new Set((text.toLowerCase().match(/[\p{L}\p{M}]{3,}/gu) ?? []));
/** The same thing asked again, in other words. */
const again = (a: string, b: string) => { const next = wordsOf(b); return [...wordsOf(a)].filter((w) => next.has(w)).length >= 2; };

export interface Point { asked: string; answered: string }

function points(lines: Said[], topics: SuggestedReplyView[]): Point[] {
  const list = exchanges(lines, topics).map((x) => ({ asked: theQuestion(x.asked), replied: x.replied, answer: answerIn(x.replied) }));
  // a question that had to be asked again before it was answered is one point, not two
  const open = list.filter((p, i) => !(p.answer === '' && list[i + 1] && isAsking(p.asked) && again(p.asked, list[i + 1].asked)));
  return open.map(({ asked, replied, answer }) => {
    let answered: string;
    const tone = tones([{ speaker: 'agent', text: replied }])[0];
    if (tone === 'refused') answered = `Declined, needs escalation: ${quote(replied, 30)}`;
    else if (answer) answered = quote(answer, 40);
    else if (tone === 'unresolved') answered = `Could not resolve it: ${quote(replied, 30)}`;
    else if (isChecking(replied)) answered = 'Said they would check; no answer was heard.';
    else answered = replied ? 'No clear answer was heard.' : 'No reply was heard.';
    return { asked: quote(asked, 30), answered };
  });
}

export function callSummary(lines: Said[], topics: SuggestedReplyView[] = []) {
  const list = points(lines, topics);
  const about = calledAbout(lines, topics);
  const answered = list.filter((p) => p.answered.startsWith('“')).length;
  const customer = !list.length ? 'No question or request was found in the saved text.'
    : `${about.length ? `Called about: ${about.join('; ')}. ` : ''}Raised ${list.length === 1 ? 'one point' : `${list.length} points`}:`;
  const agent = !lines.some((l) => l.speaker === 'agent') ? 'No reply from the agent was heard.'
    : !list.length ? 'There was no question or request to answer.'
    : answered === list.length ? `Answered ${list.length === 1 ? 'it' : `all ${list.length}`}:`
    : `Answered ${answered} of ${list.length}:`;
  return { customer, agent, points: list };
}
