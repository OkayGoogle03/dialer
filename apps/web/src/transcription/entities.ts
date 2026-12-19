import { t } from '../i18n';
/*
 * Things worth writing down from a call, found by patterns in the saved text: phone numbers, amounts of money, dates, e-mail addresses and
 * reference numbers (order, ticket, policy and the like). It reads the words, it does not understand them, so it can miss a way of saying
 * something and it can pick up a number that meant something else. People should treat the list as a help to find them in the transcript.
 */

export type EntityKind = 'phone' | 'amount' | 'date' | 'email' | 'reference';
export interface Entity { kind: EntityKind; value: string; speaker: 'agent' | 'customer'; startMs: number }
export interface Said { speaker: 'agent' | 'customer'; startMs: number; text: string }

export const ENTITY_LABEL: Record<EntityKind, string> = { phone: t('Phone numbers'), amount: t('Amounts of money'), date: t('Dates'), email: 'E-mail addresses', reference: t('Reference numbers') };

/** Hindi (Devanagari) digits written as the digits 0 to 9, so one set of patterns reads both. */
const asciiDigits = (s: string) => s.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));

const MONTHS = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const PHONE = /(?<![\d])(?:\+?91[\s-]?)?[6-9](?:[\s-]?\d){9}(?![\d])/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const SCALE = '(?:\\s*(?:lakh|lakhs|lac|crore|crores|thousand|hundred|हज़ार|हजार|लाख|करोड़))?';
const AMOUNT_BEFORE = new RegExp(`(?:₹|rs\\.?|inr|rupees?)\\s*(\\d[\\d,]*(?:\\.\\d+)?)${SCALE}`, 'gi');
const AMOUNT_AFTER = new RegExp(`(\\d[\\d,]*(?:\\.\\d+)?)${SCALE}\\s*(?:rupees?|rs\\b\\.?|₹|रुपये|रुपए|रुपया)`, 'gi');
const DATE_NUMERIC = /(?<![\d/-])\d{1,2}[/-]\d{1,2}[/-](?:\d{4}|\d{2})(?![\d/-])/g;
const DATE_WORDS = new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${MONTHS})\\b(?:\\s+\\d{4})?|\\b(?:${MONTHS})\\s+\\d{1,2}(?:st|nd|rd|th)?\\b(?:,?\\s+\\d{4})?`, 'gi');
const DATE_RELATIVE = /\b(?:today|tomorrow|yesterday|day after tomorrow|next (?:week|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|on (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b|(?<![\p{L}])(?:आज|कल|परसों)(?![\p{L}])/giu;
const REFERENCE = /\b(?:order|ticket|reference|policy|account|booking|invoice|complaint|case|claim|customer|application)(?:\s+(?:number|no\.?|id|#))?\s*(?:is|number|:|#)?\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{3,19})\b/gi;

const tidy = (s: string) => s.replace(/\s+/g, ' ').replace(/[\s.,;:!?]+$/, '').trim();
const phoneDigits = (s: string) => { const d = s.replace(/\D/g, ''); return d.length > 10 ? d.slice(-10) : d; };

/** Everything found in the lines, each thing once (the first time it is said), in the order of the call. */
export function findEntities(lines: Said[]): Entity[] {
  const seen = new Set<string>();
  const out: Entity[] = [];
  const add = (kind: EntityKind, value: string, l: Said) => {
    const v = tidy(value);
    if (!v) return;
    const key = `${kind}:${kind === 'phone' ? phoneDigits(v) : v.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ kind, value: kind === 'phone' ? phoneDigits(v) : v, speaker: l.speaker, startMs: l.startMs });
  };
  for (const l of lines) {
    const text = asciiDigits(l.text);
    for (const m of text.matchAll(EMAIL)) add('email', m[0], l);
    const withoutEmails = text.replace(EMAIL, ' ');
    for (const m of withoutEmails.matchAll(PHONE)) add('phone', m[0], l);
    for (const re of [AMOUNT_BEFORE, AMOUNT_AFTER]) for (const m of withoutEmails.matchAll(re)) add('amount', m[0], l);
    for (const m of withoutEmails.matchAll(DATE_NUMERIC)) add('date', m[0], l);
    for (const m of withoutEmails.matchAll(DATE_WORDS)) add('date', m[0], l);
    for (const m of withoutEmails.matchAll(DATE_RELATIVE)) add('date', m[0], l);
    for (const m of withoutEmails.matchAll(REFERENCE)) if (/\d/.test(m[1]) && !/^(?:\d{10}|[6-9]\d{9})$/.test(m[1])) add('reference', m[1].toUpperCase(), l);
  }
  return out.sort((a, b) => a.startMs - b.startMs);
}
