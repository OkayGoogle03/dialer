import { describe, expect, it } from 'vitest';
import { MAIN_NUMBER, offersNextNumber, pickNextNumber } from './nextNumber';

const nums = [{ id: 'a', phone: '+919000000002', label: 'Office' }, { id: 'b', phone: '+919000000003', label: null }];

describe('offering the next number', () => {
  it('is offered only after no answer, busy and invalid number', () => {
    for (const c of ['no_answer', 'busy', 'invalid_number']) expect(offersNextNumber(c)).toBe(true);
    for (const c of ['interested', 'callback', 'wrong_number', 'not_interested', '', undefined]) expect(offersNextNumber(c)).toBe(false);
  });
  it('picks the first number not yet dialled, in order, counting the main number as the first', () => {
    expect(pickNextNumber(nums, new Set([MAIN_NUMBER]))).toMatchObject({ id: 'a', position: 2 });
    expect(pickNextNumber(nums, new Set([MAIN_NUMBER, 'a']))).toMatchObject({ id: 'b', position: 3 });
    expect(pickNextNumber(nums, new Set([MAIN_NUMBER, 'b']))).toMatchObject({ id: 'a', position: 2 });
  });
  it('offers nothing when every number has been tried or there is only one', () => {
    expect(pickNextNumber(nums, new Set([MAIN_NUMBER, 'a', 'b']))).toBeNull();
    expect(pickNextNumber([], new Set([MAIN_NUMBER]))).toBeNull();
  });
});
