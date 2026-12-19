import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hi } from './hi';
import { serverText } from './serverText';

describe('text written by the server', () => {
  it('is left alone in English and when it is not known', () => {
    expect(serverText('Asha has been in after-call work for 12 minutes', 'en')).toBe('Asha has been in after-call work for 12 minutes');
    expect(serverText('Something new from the server', 'hi')).toBe('Something new from the server');
  });
  it('keeps the names and numbers of an alert', () => {
    const out = serverText('Asha K has been in after-call work for 12 minutes', 'hi');
    expect(out).toContain('Asha K');
    expect(out).toContain('12');
    expect(out).not.toContain('after-call work');
    expect(serverText('3 chats have waited longer than the first-reply target', 'hi')).toContain('3');
    expect(serverText('1 callback is more than 15 minutes overdue', 'hi')).not.toContain('overdue');
    expect(serverText('Call back (lead Meera, rule "Hot")', 'hi')).toContain('Meera');
  });
  it('has Hindi for every report name, description and column the server defines', () => {
    const src = readFileSync(resolve(__dirname, '../../../../services/api/src/reports/reports.ts'), 'utf8');
    const found = [...src.matchAll(/\b(?:label|title|description): '((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]!.replace(/\\'/g, "'"));
    expect(found.length).toBeGreaterThan(50);
    expect([...new Set(found.filter((k) => !(k in hi)))]).toEqual([]);
  });
});
