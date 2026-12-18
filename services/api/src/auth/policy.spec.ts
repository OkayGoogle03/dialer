import { describeDevice } from './sessions';
import { ipAllowed, parseAllowlist, passwordExpired, SecurityPolicy } from './policy';

describe('the list of addresses people may sign in from', () => {
  it('takes addresses and ranges separated by new lines, commas or spaces, once each, and names what is not one', () => {
    expect(parseAllowlist('198.51.100.7\n203.0.113.0/24, 2001:db8::/32  198.51.100.7')).toEqual({ entries: ['198.51.100.7', '203.0.113.0/24', '2001:db8::/32'], bad: [] });
    expect(parseAllowlist('10.0.0.0/33 office 1.2.3 ::1/129 1.2.3.4/8/1').bad).toEqual(['10.0.0.0/33', 'office', '1.2.3', '::1/129', '1.2.3.4/8/1']);
    expect(parseAllowlist('').entries).toEqual([]);
  });

  it('allows everyone with no list, and only the listed addresses with one', () => {
    expect(ipAllowed([], '203.0.113.9')).toBe(true);
    expect(ipAllowed([], undefined)).toBe(true);
    const list = ['198.51.100.0/24', '203.0.113.9', '2001:db8::/32'];
    expect(ipAllowed(list, '198.51.100.250')).toBe(true);
    expect(ipAllowed(list, '::ffff:198.51.100.4')).toBe(true); // how Node sometimes writes an IPv4 address
    expect(ipAllowed(list, '203.0.113.9')).toBe(true);
    expect(ipAllowed(list, '203.0.113.10')).toBe(false);
    expect(ipAllowed(list, '198.51.101.1')).toBe(false);
    expect(ipAllowed(list, '2001:db8:1::5')).toBe(true);
    expect(ipAllowed(list, '2001:db9::5')).toBe(false);
    expect(ipAllowed(list, undefined)).toBe(false);
    expect(ipAllowed(list, 'garbage')).toBe(false);
  });
});

describe('a password older than the company allows', () => {
  const policy = (days: number): SecurityPolicy => ({ idleMinutes: 0, allowlist: [], passwordMinLength: 12, passwordMaxAgeDays: days });
  const now = Date.UTC(2026, 11, 19);
  it('is never too old when the company has no limit', () => expect(passwordExpired(policy(0), new Date(Date.UTC(2020, 0, 1)), now)).toBe(false));
  it('is too old after the number of days', () => {
    expect(passwordExpired(policy(30), new Date(now - 29 * 86_400_000), now)).toBe(false);
    expect(passwordExpired(policy(30), new Date(now - 31 * 86_400_000), now)).toBe(true);
  });
});

describe('naming a device', () => {
  it.each([
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36', 'Chrome on Windows'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36 Edg/131.0', 'Edge on Windows'],
    ['Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36', 'Chrome on Android'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1', 'Safari on iPhone or iPad'],
    ['Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Dialer/1.0 Chrome/130.0 Electron/33.0 Safari/537.36', 'Dialer desktop app on Windows'],
    [null, 'Unknown device'],
  ])('%s is %s', (ua, want) => expect(describeDevice(ua)).toBe(want));
});
