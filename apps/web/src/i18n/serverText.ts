/**
 * Text the server writes in English (report names, column names, "needs attention" alerts), shown in the person's
 * language. Anything not known here is shown as the server sent it. Exported files stay in English.
 */
import { language, translate, type Language } from './index';

const patterns: [RegExp, string, string[]][] = [
  [/^(.+) has been in after-call work for (\d+) minutes$/, '{name} has been in after-call work for {n} minutes', ['name', 'n']],
  [/^(\d+) of the last (\d+) calls placed in the past hour failed\. Check the call server and the SIP accounts\.$/, '{failed} of the last {total} calls placed in the past hour failed. Check the call server and the SIP accounts.', ['failed', 'total']],
  [/^(\d+) chats? (?:has|have) waited longer than the first-reply target$/, '{n} chat(s) waited longer than the first-reply target', ['n']],
  [/^(\d+) callbacks? (?:is|are) more than 15 minutes overdue$/, '{n} callback(s) more than 15 minutes overdue', ['n']],
  [/^Today's answer rate is (\d+)%, below your limit of (\d+)%$/, "Today's answer rate is {rate}%, below your limit of {limit}%", ['rate', 'limit']],
  [/^Agents available now: (\d+), below your limit of (\d+)$/, 'Agents available now: {n}, below your limit of {limit}', ['n', 'limit']],
  [/^Chats waiting: (\d+), above your limit of (\d+)$/, 'Chats waiting: {n}, above your limit of {limit}', ['n', 'limit']],
  // a workflow notice: the message and the rule name were typed by a person and stay as typed
  [/^([\s\S]+) \(lead removed, rule "(.+)"\)$/, '{message} (lead removed, rule "{rule}")', ['message', 'rule']],
  [/^([\s\S]+) \(lead (.+), rule "(.+)"\)$/, '{message} (lead {lead}, rule "{rule}")', ['message', 'lead', 'rule']],
];

/**
 * One line of a customer's timeline ("Called us, answered with Asha, 2:05"). The names of agents and the note on a
 * callback were typed by people and stay as typed; the rest is put together from translated pieces.
 */
function timelineLine(text: string, lang: Language): string | null {
  const tr = (k: string, v?: Record<string, string>) => translate(lang, k, v);
  const w = (name?: string) => (name ? ' ' + tr('with {name}', { name }) : '');
  let m = /^Called us, (not answered|answered)(?: with (.+?))?(?:, (\d+:\d{2}))?$/.exec(text);
  if (m) return `${tr('Called us')}${w(m[2])}, ${tr('was ' + m[1])}${m[3] ? ', ' + m[3] : ''}`;
  m = /^We called(?: with (.+?))?, (not answered|answered)(?:, (\d+:\d{2}))?$/.exec(text);
  if (m) return `${tr('We called')}${w(m[1])}, ${tr('was ' + m[2])}${m[3] ? ', ' + m[3] : ''}`;
  m = /^Chat(?: with (.+?))?(, no reply)?(?:, rated (\d) of 5)?$/.exec(text);
  if (m) return `${tr('Chat')}${w(m[1])}${m[2] ? ', ' + tr('no reply') : ''}${m[3] ? ', ' + tr('rated {n} of 5', { n: m[3] }) : ''}`;
  m = /^Callback (planned|done|cancelled)(?: for ([^:]+?))?(?:: ([\s\S]*))?$/.exec(text);
  if (m) return `${tr('Callback ' + m[1])}${m[2] ? ' ' + tr('for {name}', { name: m[2] }) : ''}${m[3] != null ? ': ' + m[3] : ''}`;
  return null;
}

export function serverText(text: string, lang: Language = language): string {
  if (lang === 'en') return text;
  const line = timelineLine(text, lang);
  if (line) return line;
  for (const [re, key, names] of patterns) {
    const m = re.exec(text);
    if (m) return translate(lang, key, Object.fromEntries(names.map((n, i) => [n, m[i + 1]!])));
  }
  return translate(lang, text);
}
