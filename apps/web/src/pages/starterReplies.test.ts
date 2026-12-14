import { describe, expect, it } from 'vitest';
import { languageOf } from '../transcription/language';
import { repliesNext, repliesNow, suggest } from '../transcription/suggest';
import { STARTER_REPLIES } from './starterReplies';

/** As the server returns them: by topic name. */
const topics = STARTER_REPLIES.map((s) => ({ id: s.topic, ...s })).sort((a, b) => a.topic.localeCompare(b.topic));
const shown = (text: string) => suggest([{ speaker: 'customer', text }], topics)?.topics.map((t) => t.topic) ?? [];

const F = 'Fraud or unauthorised transaction', BLOCK = 'Block a lost or stolen card', CARD = 'New card, activation or card PIN', SAFE = 'PIN, OTP or CVV safety',
  NET = 'Net banking or app login', UPI = 'UPI or money transfer failed', ATM = 'ATM cash not received', REF = 'Refund', CHG = 'Charges or deductions',
  BAL = 'Account balance', STMT = 'Statement or passbook', LOAN = 'Loan or EMI', BILL = 'Credit card bill or limit', CHQ = 'Cheque or cheque book',
  KYC = 'KYC, Aadhaar or PAN', CHANGE = 'Change details or nominee', FROZEN = 'Account frozen or inactive', OPEN = 'Open or close an account',
  FD = 'Fixed or recurring deposit', BR = 'Branch, IFSC or timings', COMP = 'Complaint or service problem', UPSET = 'Unhappy or upset customer',
  MGR = 'Wants a manager or another person', LANG = 'Did not follow, or prefers another language', LATER = 'Busy, call later', END = 'End of the call',
  ANY = 'Any other question';

/** What callers say after the bank's IVR, and the topic the agent must see first. */
const CALLS: [string, string][] = [
  ['I want to know my account balance.', BAL],
  ['How much money is there in my account?', BAL],
  ['मेरा बैलेंस कितना है?', BAL],
  ['Can you send me my bank statement for the last three months?', STMT],
  ['मुझे स्टेटमेंट चाहिए', STMT],
  ['I lost my debit card, please block it.', BLOCK],
  ['Someone has stolen my wallet with my cards.', BLOCK],
  ['मेरा कार्ड खो गया है', BLOCK],
  ['Please block my card immediately.', BLOCK],
  ['My new card has not arrived, card not received.', CARD],
  ['How do I generate PIN for my new card?', CARD],
  ['मुझे नया पिन बनाना है', CARD],
  ['A man on the phone is asking for my OTP.', SAFE],
  ['I am not able to login to net banking.', NET],
  ['I forgot my password.', NET],
  ['मेरा नेट बैंकिंग नहीं चल रहा', NET],
  ['My UPI payment failed but the money was deducted.', UPI],
  ['I sent money by IMPS and it is not credited.', UPI],
  ['यूपीआई से पैसे भेजे थे, पैसे नहीं पहुँचे', UPI],
  ['The ATM did not give cash but the amount was deducted.', ATM],
  ['एटीएम से पैसे नहीं निकले लेकिन कट गए', ATM],
  ['I want my money back.', REF],
  ['मुझे रिफंड चाहिए', REF],
  ['There is some fraud transaction on my account.', F],
  ['Money was taken without my knowledge, block my card.', F],
  ['I did not make this transaction.', F],
  ['मेरे साथ धोखा हुआ है', F],
  ['Why have you deducted these charges?', CHG],
  ['What is this penalty for minimum balance?', CHG],
  ['मेरे खाते से पैसे कट गए, ये कौन सा चार्ज है', CHG],
  ['My loan EMI was deducted twice.', LOAN],
  ['What is the interest rate on a home loan?', LOAN],
  ['मेरी किस्त के बारे में पूछना था', LOAN],
  ['What is the due date of my credit card bill?', BILL],
  ['I want to increase my limit.', BILL],
  ['I need a new cheque book.', CHQ],
  ['My cheque bounced, why?', CHQ],
  ['मुझे चेक बुक चाहिए', CHQ],
  ['Is my KYC pending?', KYC],
  ['आधार लिंक हुआ या नहीं?', KYC],
  ['I want to change my mobile number.', CHANGE],
  ['How can I change my address?', CHANGE],
  ['Why is my account blocked?', FROZEN],
  ['मेरा खाता ब्लॉक हो गया है', FROZEN],
  ['I want to close my account.', OPEN],
  ['How can I open a new account?', OPEN],
  ['What is the rate for a fixed deposit?', FD],
  ['What is the IFSC code of my branch?', BR],
  ['I have a complaint about your service.', COMP],
  ['This is still not resolved.', COMP],
  ['This is the worst service, how many times do I have to call?', UPSET],
  ['बार बार कॉल करना पड़ रहा है', UPSET],
  ['Let me talk to your manager.', MGR],
  ['Sorry, I did not understand, please repeat.', LANG],
  ['I am busy right now, call me later.', LATER],
  ['No, that is all.', END],
  ['Do you sell travel insurance?', ANY],
  ['मेरा कार्ड मशीन में फंस गया', BLOCK],
  ['Sir my card got swallowed by the machine.', BLOCK],
  ['I transferred money to the wrong person.', UPI],
  ['The machine took my money but nothing came out.', ATM],
  ['My card has expired, what should I do?', CARD],
  ['Someone called me and took money from my account.', F],
  ['I want to add a nominee to my account.', CHANGE],
  ['खाते में कितना बचा है', BAL],
  ['ऐप खुल नहीं रहा है', NET],
];

/** Ordinary talk in a call, which must not put anything new on the screen. */
const QUIET = ['Hello.', 'Yes.', 'Okay, thank you.', 'My name is Ravi.', 'Hmm, one moment.', 'जी हाँ', 'ठीक है, धन्यवाद', 'It was on Monday.', 'Fine, please go ahead.'];

describe('ready-made bank replies', () => {
  it.each(CALLS)('%s', (text, topic) => expect(shown(text)[0]).toBe(topic));
  it.each(QUIET)('stays quiet for "%s"', (text) => expect(shown(text)).toEqual([]));

  it('fits the limits the server accepts', () => {
    expect(topics.length).toBeLessThanOrEqual(50);
    for (const t of topics) {
      expect(t.words.length).toBeLessThanOrEqual(60);
      expect(t.words.every((w) => w.length <= 60)).toBe(true);
      expect(t.replies.length).toBeGreaterThanOrEqual(2);
      expect(repliesNow(t.replies).length).toBeLessThanOrEqual(18);
      expect(repliesNext(t.replies).length).toBeLessThanOrEqual(18);
      expect(t.replies.every((r) => r.length <= 300)).toBe(true);
    }
  });
  it.each(topics.map((t) => [t.topic, t] as const))('writes each reply of %s in all three languages, unmixed', (_, t) => {
    for (const list of [repliesNow(t.replies), repliesNext(t.replies)]) {
      list.forEach((reply, i) => expect([reply, languageOf(reply)]).toEqual([reply, (['en', 'hi', 'hinglish'] as const)[i % 3]]));
      expect(list.length % 3).toBe(0);
    }
    for (const reply of t.replies) if (/\p{Script=Devanagari}/u.test(reply)) expect(reply).not.toMatch(/[A-Za-z]/);
  });
  it('promises no amount or number of days, and never asks for a secret', () => {
    for (const reply of topics.flatMap((t) => t.replies)) {
      expect(reply).not.toMatch(/₹|\brupees?\b|\d+\s*(working\s+)?(days?|hours?|din|ghante|दिन|घंटे)/i);
      expect(reply).not.toMatch(/(?<!not )(?<!never )\b(tell|give|share|send) (me|us) (your|the) (PIN|OTP|CVV|password|card number)/i);
    }
  });
});
