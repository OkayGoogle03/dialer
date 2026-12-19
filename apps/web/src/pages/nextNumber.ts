import type { ExtraNumber } from './LeadNumbers';

/** Results after which the agent is offered the lead's next number. Other results (answered, interested, wrong number…) end the attempt. */
export const OFFER_AFTER = ['no_answer', 'busy', 'invalid_number'] as const;
export const MAIN_NUMBER = 'main';

export const offersNextNumber = (code: string | undefined) => !!code && (OFFER_AFTER as readonly string[]).includes(code);

/** The first of the lead's other numbers that has not been dialled yet, with its place in the order (the main number is 1). */
export function pickNextNumber(numbers: ExtraNumber[], tried: ReadonlySet<string>): (ExtraNumber & { position: number }) | null {
  const i = numbers.findIndex((n) => !tried.has(n.id));
  return i < 0 ? null : { ...numbers[i], position: i + 2 };
}
