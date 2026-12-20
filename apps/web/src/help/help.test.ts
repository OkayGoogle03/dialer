import { describe, expect, it } from 'vitest';
import { MODULES } from '../components/navModel';
import content from './content.json';
import { helpFor } from './help';

const all = () => true;

describe('help', () => {
  it('has a section for every module in the menu', () => {
    const ids = content.map((m) => m.id);
    for (const m of MODULES.filter((m) => m.id !== 'help')) expect(ids).toContain(m.id);
  });

  it('says the same number of things in both languages', () => {
    for (const m of content) for (const s of m.screens) expect([s.id, s.hi.items.length]).toEqual([s.id, s.en.items.length]);
  });

  it('writes button names without the brackets', () => {
    for (const lang of ['en', 'hi'] as const) expect(JSON.stringify(helpFor(lang, all).map((m) => m.screens.map((s) => s.items)))).not.toMatch(/\[[A-Z]/);
  });

  it('leaves out screens the person may not open, and searches the rest', () => {
    const none = helpFor('en', () => false).flatMap((m) => m.screens.map((s) => s.id));
    expect(none).toContain('dashboard');
    expect(none).not.toContain('users');
    expect(helpFor('en', all, 'wall board screen office').flatMap((m) => m.screens.map((s) => s.id))).toEqual(['wallboard']);
  });
});
