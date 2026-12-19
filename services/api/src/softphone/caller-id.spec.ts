import { callerIdUri, chooseCallerId } from './caller-id';

const nums = ['+919000000003', '+919000000001', '+919000000002'];

describe('choosing the number a customer sees', () => {
  it('shows nothing when it is off or there are no numbers', () => {
    expect(chooseCallerId('off', nums, '9810000001', null, 0)).toBeNull();
    expect(chooseCallerId('sticky', [], '9810000001', null, 0)).toBeNull();
    expect(chooseCallerId('rotate', [], '9810000001', null, 0)).toBeNull();
  });
  it('rotate takes turns in a fixed order and wraps round', () => {
    const seq = [0, 1, 2, 3, 4].map((turn) => chooseCallerId('rotate', nums, 'x', null, turn));
    expect(seq).toEqual(['+919000000001', '+919000000002', '+919000000003', '+919000000001', '+919000000002']);
  });
  it('sticky keeps the number the customer was last shown while it is still listed', () => {
    expect(chooseCallerId('sticky', nums, '9810000001', '+919000000002', 7)).toBe('+919000000002');
  });
  it('sticky picks the same number for the same customer, and a listed one, when none was shown before', () => {
    const a = chooseCallerId('sticky', nums, '9810000001', null, 0);
    expect(nums).toContain(a);
    for (let i = 0; i < 5; i++) expect(chooseCallerId('sticky', [...nums].reverse(), '9810000001', null, i)).toBe(a);
    // a number that was removed from the list is not used again
    expect(nums).toContain(chooseCallerId('sticky', nums, '9810000001', '+919999999999', 0));
  });
  it('spreads different customers over the numbers', () => {
    const used = new Set(Array.from({ length: 60 }, (_, i) => chooseCallerId('sticky', nums, `98100000${String(i).padStart(2, '0')}`, null, 0)));
    expect(used.size).toBe(3);
  });
});

describe('the identity sent with the call', () => {
  it('is a sip address for a clean number and nothing otherwise', () => {
    expect(callerIdUri('+919000000001', 'pbx.example.test')).toBe('sip:+919000000001@pbx.example.test');
    expect(callerIdUri('9000000001', 'h')).toBe('sip:9000000001@h');
    expect(callerIdUri(null, 'h')).toBeNull();
    expect(callerIdUri('90 00\r\nX: y', 'h')).toBeNull();
  });
});
