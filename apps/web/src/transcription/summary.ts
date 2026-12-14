/*
 * The call in two short paragraphs: what the customer called about, and what the agent did. Put together by rules from the saved
 * words (topics, and how each answer went), so it quotes rather than rephrases. No AI.
 */
import type { SuggestedReplyView } from '@dialer/shared-types';
import { calledAbout, exchanges, isChecking, Said, topicsIn } from './suggest';
import { Tone, tones } from './tone';

const QUOTE_WORDS = 20;
const quote = (text: string) => {
  const words = text.trim().replace(/[\s.!।]+$/, '').split(/\s+/);
  return `“${words.slice(0, QUOTE_WORDS).join(' ')}${words.length > QUOTE_WORDS ? '…' : ''}”`;
};

function customerSummary(lines: Said[], topics: SuggestedReplyView[]): string {
  const asked = exchanges(lines, topics).map((x) => x.asked);
  if (!asked.length) return 'No question or request was found in the saved text.';
  const about = calledAbout(lines, topics);
  const first = about.length ? `Called about: ${about.join('; ')}.` : `Asked: ${quote(asked[0])}.`;
  if (about.length) return `${first} In their words: ${quote(asked[0])}.`;
  return asked.length > 1 ? `${first} Later asked: ${quote(asked[asked.length - 1])}.` : first;
}

const SAID: [Tone, (matters: string) => string][] = [
  ['resolved', (m) => `gave an answer or next step on ${m}`],
  ['unresolved', (m) => `could not resolve ${m}`],
  ['refused', (m) => `declined ${m} (needs escalation)`],
];

function agentSummary(lines: Said[], topics: SuggestedReplyView[]): string {
  if (!lines.some((l) => l.speaker === 'agent')) return 'No reply from the agent was heard.';
  const colours = tones(lines);
  const outcome = new Map<string, Tone>(); // by matter; a later answer replaces an earlier one
  let matter = 'the request';
  let step = '';
  lines.forEach((l, i) => {
    if (l.speaker === 'customer') { matter = topicsIn(l.text, topics)[0]?.topic ?? matter; return; }
    const tone = colours[i];
    if (!tone) return;
    outcome.set(matter, tone);
    if (tone === 'resolved') step = l.text;
  });
  const parts = SAID.flatMap(([tone, say]) => {
    const matters = [...outcome].filter(([, t]) => t === tone).map(([m]) => m);
    return matters.length ? [say(matters.join(', '))] : [];
  });
  if (!parts.length) {
    return lines.some((l) => l.speaker === 'agent' && isChecking(l.text)) ? 'Said they would check, but no result or next step was heard.' : 'Replied, but no clear result or next step was heard.';
  }
  const done = parts.join('; ');
  return `${done[0].toUpperCase()}${done.slice(1)}.${step ? ` Told the customer: ${quote(step)}.` : ''}`;
}

export const callSummary = (lines: Said[], topics: SuggestedReplyView[] = []) => ({ customer: customerSummary(lines, topics), agent: agentSummary(lines, topics) });
