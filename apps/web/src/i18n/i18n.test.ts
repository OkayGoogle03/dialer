import { describe, expect, it } from 'vitest';
import { fill, translate } from './index';
import { hi } from './hi';

describe('translating screen text', () => {
  it('fills the places in a sentence and leaves unknown places alone', () => {
    expect(fill('Hello {name}, {n} left', { name: 'Asha', n: 3 })).toBe('Hello Asha, 3 left');
    expect(fill('Hello {who}', { name: 'x' })).toBe('Hello {who}');
    expect(fill('No places')).toBe('No places');
  });
  it('shows English when there is no translation, and for English itself', () => {
    expect(translate('en', 'Save')).toBe('Save');
    expect(translate('hi', 'A sentence nobody translated {x}', { x: 1 })).toBe('A sentence nobody translated 1');
  });
  it('shows the Hindi text, with its places filled', () => {
    hi['__test {n}'] = 'परीक्षण {n}';
    expect(translate('hi', '__test {n}', { n: 2 })).toBe('परीक्षण 2');
    delete hi['__test {n}'];
  });
});

describe('the Hindi dictionary', () => {
  it('keeps the same {places} as the English text, so a sentence is never broken', () => {
    const places = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
    for (const [en, h] of Object.entries(hi)) expect({ en, places: places(h) }).toEqual({ en, places: places(en) });
  });
  it('has no empty translations and no key that only repeats itself', () => {
    for (const [en, h] of Object.entries(hi)) { expect(h.trim()).not.toBe(''); expect(h).not.toBe(en); }
  });
});

describe('coverage of the screens that are translated', () => {
  it('has a Hindi text for every t(\'...\') used in the code and every menu name', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const root = path.resolve(__dirname, '..');
    const files: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (/\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) && !f.includes(`${path.sep}i18n${path.sep}`)) files.push(f); } };
    walk(root);
    const missing = new Set<string>();
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8');
      for (const m of src.matchAll(/\btr?\('((?:[^'\\]|\\.)*)'/g)) { const key = m[1].replace(/\\'/g, "'"); if (!(key in hi)) missing.add(`${path.basename(f)}: ${key}`); }
    }
    const nav = fs.readFileSync(path.join(root, 'components', 'navModel.tsx'), 'utf8');
    for (const m of nav.matchAll(/label: '((?:[^'\\]|\\.)*)'/g)) if (!(m[1] in hi)) missing.add(`navModel: ${m[1]}`);
    expect([...missing]).toEqual([]);
  });
});
