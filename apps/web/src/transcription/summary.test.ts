import { describe, expect, it } from 'vitest';
import { STARTER_REPLIES } from '../pages/starterReplies';
import { callSummary } from './summary';
import { tones } from './tone';

const topics = STARTER_REPLIES.map((s) => ({ id: s.topic, ...s }));
let at = 0;
const say = (speaker: 'agent' | 'customer', text: string) => ({ speaker, text, startMs: (at += 20_000) });

describe('call summary', () => {
  const call = [
    say('customer', 'मुझे अपने खाते की fees के बारे में जानना था.'),
    say('agent', 'मैं check करता हूं कि यह कौन सा charge है?'),
    say('agent', 'आपने कई बार transfer किए हैं, इस कारण यह fees लगी है.'),
    say('customer', 'तो limit क्या है? मैं कितना amount transfer कर सकता हूं?'),
    say('agent', 'जी मैं check करके बताता हूं.'),
    say('customer', 'आपने अभी तक नहीं बताया कि एक दिन में कितना amount transfer कर सकता हूं?'),
    say('agent', 'इंतज़ार करने के लिए धन्यवाद. आप एक दिन में पचास हज़ार तक बिना charge के transfer कर सकते हैं.'),
    say('customer', 'क्या charges कम करने का कोई तरीका है?'),
    say('agent', 'ठीक है मैं देखता हूं.'),
    say('customer', 'जी आपका बहुत बहुत धन्यवाद.'),
    say('agent', 'जी आपका भी धन्यवाद.'),
  ];
  const s = callSummary(call, topics);

  it('lists every point with its answer under the same number, a repeated question once', () => {
    expect(s.points).toEqual([
      { asked: '“मुझे अपने खाते की fees के बारे में जानना था”', answered: '“आपने कई बार transfer किए हैं, इस कारण यह fees लगी है”' },
      { asked: '“आपने अभी तक नहीं बताया कि एक दिन में कितना amount transfer कर सकता हूं?”', answered: '“आप एक दिन में पचास हज़ार तक बिना charge के transfer कर सकते हैं”' },
      { asked: '“क्या charges कम करने का कोई तरीका है?”', answered: 'Said they would check; no answer was heard.' },
    ]);
    expect(s.customer).toContain('Raised 3 points:');
    expect(s.agent).toBe('Answered 2 of 3:');
  });

  it('does not call an answer about transfers off the subject of a question about fees', () => {
    expect(tones(call)).not.toContain('unresolved');
  });

  it('does not claim an answer that was not heard', () => {
    const asked = say('customer', 'What is my account balance?');
    expect(callSummary([asked], topics).agent).toBe('No reply from the agent was heard.');
    expect(callSummary([asked, say('agent', 'Please wait, let me check.')], topics).points[0].answered).toBe('Said they would check; no answer was heard.');
    expect(callSummary([asked, say('agent', 'I am unable to help you with that.')], topics).points[0].answered).toContain('Declined, needs escalation');
    expect(callSummary([say('customer', 'Okay.')]).customer).toBe('No question or request was found in the saved text.');
  });
});
