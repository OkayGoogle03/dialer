import { codeAt, fromBase32, newRecoveryCode, newSecret, otpauthUri, stepOf, toBase32, verifyTotp } from './totp';

// the secret of RFC 6238's test vectors: the ASCII text 12345678901234567890
const RFC = Buffer.from('12345678901234567890');

describe('one-time codes', () => {
  it('match the official test vectors (RFC 6238, SHA-1)', () => {
    expect(codeAt(RFC, 59 / 30 | 0, 8)).toBe('94287082');
    expect(codeAt(RFC, Math.floor(1111111109 / 30), 8)).toBe('07081804');
    expect(codeAt(RFC, Math.floor(1234567890 / 30), 8)).toBe('89005924');
    expect(codeAt(RFC, Math.floor(2000000000 / 30), 8)).toBe('69279037');
    expect(codeAt(RFC, 59 / 30 | 0)).toBe('287082'); // the six-digit form an app shows
  });

  it('writes and reads the secret as base32', () => {
    expect(toBase32(RFC)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(fromBase32('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')).toEqual(RFC);
    expect(fromBase32('gezd gnbv-gy3t qojq GEZDGNBVGY3TQOJQ')).toEqual(RFC); // case, spaces and dashes do not matter
    expect(() => fromBase32('not base32!')).toThrow();
    const s = newSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(fromBase32(s)).toHaveLength(20);
  });

  it('accepts the code of this step and one either side, refuses others and refuses a code used already', () => {
    const secret = toBase32(RFC);
    const now = 1_700_000_015_000;
    const step = stepOf(now);
    const at = (s: number) => codeAt(RFC, s);
    expect(verifyTotp(secret, at(step), now)).toBe(step);
    expect(verifyTotp(secret, at(step - 1), now)).toBe(step - 1);
    expect(verifyTotp(secret, at(step + 1), now)).toBe(step + 1);
    expect(verifyTotp(secret, at(step - 2), now)).toBeNull();
    expect(verifyTotp(secret, at(step + 2), now)).toBeNull();
    expect(verifyTotp(secret, at(step), now, step)).toBeNull(); // used once already
    expect(verifyTotp(secret, at(step - 1), now, step)).toBeNull(); // and nothing older after it
    expect(verifyTotp(secret, at(step + 1), now, step)).toBe(step + 1);
  });

  it('refuses anything that is not six digits', () => {
    const secret = toBase32(RFC);
    for (const bad of ['', '12345', '1234567', 'abcdef', '12 345', '１２３４５６']) expect(verifyTotp(secret, bad)).toBeNull();
  });

  it('gives the app an address with the secret and the way the codes are made', () => {
    const uri = otpauthUri('ABCDEFGHIJKLMNOP', 'priya@demo.test', 'Demo Bank');
    expect(uri).toBe('otpauth://totp/Demo%20Bank:priya%40demo.test?secret=ABCDEFGHIJKLMNOP&issuer=Demo%20Bank&algorithm=SHA1&digits=6&period=30');
  });

  it('makes recovery codes that look the same each time and differ', () => {
    const codes = Array.from({ length: 8 }, newRecoveryCode);
    for (const c of codes) expect(c).toMatch(/^[a-z2-7]{5}-[a-z2-7]{5}$/);
    expect(new Set(codes).size).toBe(8);
  });
});
