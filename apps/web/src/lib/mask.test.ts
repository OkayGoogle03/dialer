import { describe, expect, it } from 'vitest';
import { maskNumber } from './mask';

describe('hiding a number on screen', () => {
  it.each([
    ['+919876543210', '+919••••••210'],
    ['9876543210', '98•••••210'],
    ['+91 98765 43210', '+919••••••210'],
    ['4001', '4001'],
  ])('%s is shown as %s', (raw, want) => expect(maskNumber(raw)).toBe(want));
});
