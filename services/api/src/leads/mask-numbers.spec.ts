import { maskNumber } from './mask-numbers';

describe('hiding a number', () => {
  it.each([
    ['+919876543210', '+919••••••210'],
    ['9876543210', '98•••••210'],
    ['02223456789', '02••••••789'],
    ['+14155552671', '+141•••••671'],
    ['+91 98765 43210', '+919••••••210'],
  ])('%s is shown as %s', (raw, want) => expect(maskNumber(raw)).toBe(want));

  it('leaves an extension alone and keeps the length of a number', () => {
    expect(maskNumber('4001')).toBe('4001');
    expect(maskNumber('123456')).toBe('123456');
    expect(maskNumber('+919876543210')).toHaveLength('+919876543210'.length);
    expect(maskNumber(null)).toBeNull();
    expect(maskNumber(undefined)).toBeNull();
  });

  it('never shows more than the first four and last three characters', () => {
    const shown = maskNumber('+919876543210')!;
    expect(shown.replace(/•/g, '')).toBe('+919210');
    expect(shown).not.toContain('8765');
  });
});
