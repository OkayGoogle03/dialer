import { describe, expect, it } from 'vitest';
import { STARTER_REPLIES } from '../pages/starterReplies';
import { callSummary } from './summary';

const topics = STARTER_REPLIES.map((s) => ({ id: s.topic, ...s }));
let at = 0;
const say = (speaker: 'agent' | 'customer', text: string) => ({ speaker, text, startMs: (at += 20_000) });

describe('call summary', () => {
  it('says what was asked and how each matter went', () => {
    const s = callSummary([
      say('customer', 'मुझे अपने KYC status के बारे में जानकारी चाहिए थी।'),
      say('agent', 'मैं आपका KYC status check करता हूं. कृपया थोड़ा इंतज़ार कीजिए.'),
      say('agent', 'Sorry for the delay, your KYC is not completed yet; please visit your nearest ABC Bank branch.'),
      say('customer', 'I also lost my debit card, please block it.'),
      say('agent', 'I am unable to help you with that.'),
    ], topics);
    expect(s.customer).toBe('Called about: KYC, Aadhaar or PAN; Block a lost or stolen card. In their words: “मुझे अपने KYC status के बारे में जानकारी चाहिए थी”.');
    expect(s.agent).toBe('Gave an answer or next step on KYC, Aadhaar or PAN; declined Block a lost or stolen card (needs escalation). Told the customer: “Sorry for the delay, your KYC is not completed yet; please visit your nearest ABC Bank branch”.');
  });

  it('does not claim a result that was not heard', () => {
    const asked = say('customer', 'What is my account balance?');
    expect(callSummary([asked], topics).agent).toBe('No reply from the agent was heard.');
    expect(callSummary([asked, say('agent', 'Please wait, let me check.')], topics).agent).toBe('Said they would check, but no result or next step was heard.');
  });

  it('quotes the requests when no topic is known, and says so when nothing was asked', () => {
    expect(callSummary([say('customer', 'Do you have parking at your office?'), say('agent', 'Yes.'), say('customer', 'When does it open in the morning?')]).customer)
      .toBe('Asked: “Do you have parking at your office?”. Later asked: “When does it open in the morning?”.');
    expect(callSummary([say('customer', 'Okay.')]).customer).toBe('No question or request was found in the saved text.');
  });
});
