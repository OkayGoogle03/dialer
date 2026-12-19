import { saysPhrase } from './core';
import { isAsking, isChecking, Said } from './suggest';
import { t } from '../i18n';

/*
 * The colour of a sentence: what the customer says, and how the agent's answer went. Decided from the words used, on this device:
 * no AI, so it can miss a way of saying something. A sentence that is none of these stays plain.
 */
export type Tone = 'query' | 'resolved' | 'unresolved' | 'refused';
export const TONE_LABEL: Record<Tone, string> = { query: t('Customer query'), resolved: t('Resolved'), unresolved: t('Unresolved or off-topic'), refused: t('Refused, escalate') };

/** The agent will not or cannot help. */
const REFUSED = ['unable to help', 'unable to assist', 'cannot help', "can't help", 'can not help', 'not able to help', 'cannot assist', "can't assist", 'do not have access', "don't have access", 'no access', 'not allowed', 'cannot do that', "can't do that", 'nothing i can do', 'nothing we can do', 'not possible',
  'मदद नहीं कर सकता', 'मदद नहीं कर सकती', 'मदद नहीं कर सकते', 'मदद नहीं कर पाऊंगा', 'मदद नहीं कर पाऊंगी', 'access नहीं', 'एक्सेस नहीं', 'अनुमति नहीं', 'संभव नहीं', 'कुछ नहीं कर सकता', 'कुछ नहीं कर सकते'];
/** The agent could not find or confirm what was asked. */
const UNRESOLVED = ['unable to find', 'cannot find', "can't find", 'could not find', "couldn't find", 'not able to find', 'unable to locate', 'cannot locate', 'no record', 'not found', 'do not have that', "don't have that", 'no information', 'not sure', "don't know", 'do not know', 'not able to confirm', 'unable to confirm', 'cannot confirm', 'cannot see', 'do not see', "don't see",
  'नहीं मिल रहा', 'नहीं मिल रही', 'नहीं मिला', 'नहीं मिली', 'पता नहीं', 'जानकारी नहीं', 'रिकॉर्ड नहीं', 'record नहीं', 'नहीं ढूंढ', 'ढूंढ नहीं'];
/** A result, or a clear next step. */
const RESOLVED = ['completed', 'is complete', 'up to date', 'successful', 'resolved', 'approved', 'activated', 'updated', 'is now blocked', 'has been blocked', 'i have blocked', 'i have registered', 'registered your', 'i have raised', 'i have placed', 'reference number', 'ticket number', 'already', 'please visit', 'visit your', 'visit the', 'visit our', 'please submit', 'you can', 'please try', 'nothing more is needed', 'will be credited', 'has been',
  'पूरा है', 'पूरा हो', 'हो गया', 'हो गई', 'हो चुका', 'हो चुकी', 'जमा करें', 'जमा कीजिए', 'जमा कर दीजिए', 'visit कीजिए', 'visit करें', 'शाखा में जाएँ', 'शाखा जाइए', 'branch जाइए', 'branch में जाकर', 'रेफरेंस नंबर', 'reference number', 'दर्ज कर', 'दर्ज हो', 'कर सकते हैं', 'बाकी है', 'pending है'];

const says = (text: string, list: string[]) => list.some((w) => saysPhrase(text, w));

/** What a sentence is about, broadly: a reply about one of these to a question about another is off the subject. */
const SUBJECTS: string[][] = [
  ['KYC', 'Aadhaar', 'Aadhar', 'PAN card', 'केवाईसी', 'आधार', 'पैन कार्ड'],
  ['loan', 'EMI', 'लोन', 'किस्त'],
  ['card', 'ATM', 'UPI', 'balance', 'statement', 'refund', 'cheque', 'transaction', 'transfer', 'कार्ड', 'एटीएम', 'यूपीआई', 'बैलेंस', 'स्टेटमेंट', 'रिफंड', 'चेक बुक', 'ट्रांज़ैक्शन'],
  ['fixed deposit', 'FD', 'एफडी'],
  ['net banking', 'password', 'login', 'नेट बैंकिंग', 'पासवर्ड'],
];
// a PAN card is an identity paper, not a bank card
const subjects = (text: string) => SUBJECTS.flatMap((words, i) => (says(i === 0 ? text : text.replace(/pan card|पैन कार्ड/giu, ' '), words) ? [i] : []));

const FEES = ['fee', 'fees', 'charge', 'charges', 'deducted', 'फीस', 'शुल्क', 'चार्ज'];

/** The sentences of a turn that state something: questions, and saying one is about to check, are not answers. */
const statements = (text: string) => text.split(/(?<=[.?!।？])\s+/).filter((s) => !/[?？]\s*$/.test(s) && !(isChecking(s) && !says(s, RESOLVED))).join(' ');

function agentTone(text: string, asked: number[]): Tone | null {
  if (says(text, REFUSED)) return 'refused';
  if (says(text, UNRESOLVED)) return 'unresolved';
  const said = statements(text);
  if (!said) return null;
  const about = subjects(said);
  if (asked.length && about.length && !about.some((s) => asked.includes(s))) return 'unresolved';
  return says(said, RESOLVED) ? 'resolved' : null;
}

/** One tone for each line, in the order given. */
export function tones(lines: (Said & { pending?: boolean })[]): (Tone | null)[] {
  let asked: number[] = []; // what the customer last asked about
  return lines.map(({ speaker, text, pending }) => {
    if (speaker === 'customer') {
      const about = subjects(text);
      // a question about a fee can rightly be answered by talking of cards, transfers or limits
      if (says(text, FEES)) asked = [];
      else if (about.length && (isAsking(text) || !asked.length)) asked = about;
      return 'query';
    }
    // words still being heard change from moment to moment: coloured once they have settled
    return pending ? null : agentTone(text, asked);
  });
}
