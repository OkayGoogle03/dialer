import { maskSensitive } from './mask';

describe('maskSensitive', () => {
  it.each([
    ['card 4111 1111 1111 1111 ok', 'card •••• •••• •••• •••• ok'],
    ['OTP is 482913.', 'OTP is ••••••.'],
    ['account 0012-3456-78', 'account ••••-••••-••'],
    ['ओटीपी ४८२९ है', 'ओटीपी •••• है'],
    ['4 8 2 9', '• • • •'],
  ])('hides %s', (raw, want) => expect(maskSensitive(raw)).toBe(want));

  it.each(['I will call at 5 pm', 'room 204', 'नमस्ते, कैसे हो?', 'four two one nine'])('leaves %s', (raw) => expect(maskSensitive(raw)).toBe(raw));
});
