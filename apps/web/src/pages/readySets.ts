import { INSURANCE_REPLIES } from './insuranceReplies';
import type { ReadyTopic } from './readyTopic';
import { SHOP_REPLIES } from './shopReplies';
import { STARTER_REPLIES } from './starterReplies';

/** Topics every kind of business needs; they are written once, with the bank's. */
const GENERAL = ['Complaint or service problem', 'Unhappy or upset customer', 'Wants a manager or another person', 'Did not follow, or prefers another language', 'Busy, call later', 'End of the call', 'Any other question'];
const general = STARTER_REPLIES.filter((t) => GENERAL.includes(t.topic));

export const READY_SETS: { value: string; label: string; topics: ReadyTopic[] }[] = [
  { value: 'bank', label: 'Bank', topics: STARTER_REPLIES },
  { value: 'insurance', label: 'Insurance', topics: [...INSURANCE_REPLIES, ...general] },
  { value: 'shop', label: 'Online shopping', topics: [...SHOP_REPLIES, ...general] },
];
