/**
 * Turns what a person typed into one stored form, or null when it cannot be a mobile number.
 *  - Indian mobile (10 digits starting 6-9, with or without 0, 91 or +91): stored as +91XXXXXXXXXX
 *  - any other country: must start with + and have 8-15 digits: stored as +digits
 */
export function normalizeMobile(raw: string): string | null {
  const text = raw.trim();
  if (!text || !/^[+\d\s().-]+$/.test(text)) return null;
  const digits = text.replace(/\D/g, '');
  if (text.startsWith('+')) {
    if (digits.startsWith('91')) return /^91[6-9]\d{9}$/.test(digits) ? `+${digits}` : null;
    return digits.length >= 8 && digits.length <= 15 && digits[0] !== '0' ? `+${digits}` : null;
  }
  let national = digits;
  if (national.length === 12 && national.startsWith('91')) national = national.slice(2);
  else if (national.length === 11 && national.startsWith('0')) national = national.slice(1);
  return /^[6-9]\d{9}$/.test(national) ? `+91${national}` : null;
}
