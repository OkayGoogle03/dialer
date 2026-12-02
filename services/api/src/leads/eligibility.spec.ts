import { dncKey } from './eligibility';

describe('dncKey', () => {
  it.each([
    ['9876543210', '+919876543210'],
    ['+91 98765-43210', '+919876543210'],
    ['022 2345 6789', '02223456789'],
    ['+14155552671', '+14155552671'],
  ])('keys %s as %s', (raw, want) => expect(dncKey(raw)).toBe(want));

  it.each(['', '2001', '12345', 'abc', '12345678901234567', '9876543210x'])('has no key for %s', (raw) => expect(dncKey(raw)).toBeNull());
});
