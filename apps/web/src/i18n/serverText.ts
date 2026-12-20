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

export function serverText(text: string, lang: Language = language): string {
  if (lang === 'en') return text;
  for (const [re, key, names] of patterns) {
    const m = re.exec(text);
    if (m) return translate(lang, key, Object.fromEntries(names.map((n, i) => [n, m[i + 1]!])));
  }
  return translate(lang, text);
}
