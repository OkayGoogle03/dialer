import { describe, expect, it } from 'vitest';
import { tones } from './tone';

const customer = (text: string) => ({ speaker: 'customer' as const, text });
const agent = (text: string) => ({ speaker: 'agent' as const, text });
const ask = customer('मुझे अपने KYC status के बारे में जानकारी चाहिए थी।');
const answer = (text: string) => tones([ask, agent(text)])[1];

describe('sentence colours', () => {
  it('marks what the customer says as their query', () => {
    expect(tones([ask])).toEqual(['query']);
  });
  it.each([
    'Sorry for the delay, I checked your account’s KYC status and it is already completed.',
    'Sorry for the delay, your KYC is not completed yet; please visit your nearest ABC Bank branch to complete it.',
    'इंतज़ार करने के लिए धन्यवाद। आपका KYC पूरा है, आपको अभी कुछ और करने की ज़रूरत नहीं है।',
    'आपका KYC अभी pending है। कृपया बाकी दस्तावेज़ बैंक की शाखा से जमा करें।',
    'Please visit your nearest branch.',
  ])('is resolved: %s', (text) => expect(answer(text)).toBe('resolved'));
  it.each([
    'Sorry, we are unable to find your record.',
    'मुझे आपका record नहीं मिल रहा है।',
    'Your loan EMI has been paid.',
  ])('is unresolved or off the subject: %s', (text) => expect(answer(text)).toBe('unresolved'));
  it.each([
    'I am unable to help you.',
    'We do not have access to this.',
    'मैं इसमें आपकी मदद नहीं कर सकता।',
  ])('is a refusal: %s', (text) => expect(answer(text)).toBe('refused'));
  it.each([
    'Hello, how can I help you?',
    'Let me check the KYC status on your account.',
    'मैं आपका KYC स्टेटस चेक करता हूँ। कृपया थोड़ा इंतज़ार कीजिए।',
    'Has your KYC been completed?',
    'ठीक है।',
  ])('stays plain: %s', (text) => expect(answer(text)).toBeNull());
  it('waits for the agent’s words to settle before colouring them', () => {
    expect(tones([ask, { ...agent('I am unable to help you.'), pending: true }])[1]).toBeNull();
  });
});
