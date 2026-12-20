import { Language, translate } from '../i18n';
import content from './content.json';

export interface HelpScreen { id: string; to: string; name: string; about: string; items: string[] }
export interface HelpModule { id: string; name: string; screens: HelpScreen[] }

/** `[Button name]` in the text is shown exactly as that button is labelled on screen in the same language. */
const labels = (lang: Language, text: string) => text.replace(/\[([^\]]+)\]/g, (_, label: string) => translate(lang, label));

/** The help in one language: only the screens this person may open, and only those that match the search words. */
export function helpFor(lang: Language, can: (perm: string) => boolean, search = ''): HelpModule[] {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return content.map((m) => ({
    id: m.id,
    name: m[lang],
    screens: m.screens
      .filter((s) => !('perm' in s) || !s.perm || can(s.perm as string))
      .map((s) => ({ id: s.id, to: s.to, name: s[lang].name, about: labels(lang, s[lang].about), items: s[lang].items.map((i) => labels(lang, i)) }))
      .filter((s) => { const all = `${m[lang]} ${s.name} ${s.about} ${s.items.join(' ')}`.toLowerCase(); return words.every((w) => all.includes(w)); }),
  })).filter((m) => m.screens.length > 0);
}
