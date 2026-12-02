import { BadRequestException } from '@nestjs/common';
import { cleanConfig, signBody } from './integrations';
import { BlockedTargetError, guardedLookup, isPrivateAddress } from './netguard';

describe('private address check', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1'])('treats %s as private', (ip) => expect(isPrivateAddress(ip)).toBe(true));
  it.each(['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '100.63.0.1', '203.0.113.5', '2606:4700:4700::1111'])('treats %s as public', (ip) => expect(isPrivateAddress(ip)).toBe(false));

  it('refuses a private address at connection time, and lets it through only when allowed', (done) => {
    guardedLookup(false)('127.0.0.1', {}, (err) => {
      expect(err).toBeInstanceOf(BlockedTargetError);
      guardedLookup(true)('127.0.0.1', {}, (e2, address) => { expect(e2).toBeNull(); expect(address).toBe('127.0.0.1'); done(); });
    });
  });

  it('refuses a name that resolves to a private address', (done) => {
    guardedLookup(false)('localhost', { all: true }, (err) => { expect(err).toBeInstanceOf(BlockedTargetError); done(); });
  });
});

describe('webhook settings', () => {
  const ok = { url: 'https://example.com/hook', events: ['lead.created'] };
  it('accepts an https address and known events, once each', () => {
    expect(cleanConfig('webhook', { ...ok, events: ['lead.created', 'lead.created', 'dnc.added'], extra: 'x' }, false)).toEqual({ url: 'https://example.com/hook', events: ['lead.created', 'dnc.added'] });
  });
  it.each([
    [{ ...ok, url: 'http://example.com/hook' }, false],
    [{ ...ok, url: 'not a url' }, false],
    [{ ...ok, url: 'https://user:pw@example.com/x' }, true],
    [{ ...ok, events: [] }, true],
    [{ ...ok, events: ['lead.exploded'] }, true],
  ])('refuses %j', (cfg, allowHttp) => expect(() => cleanConfig('webhook', cfg, allowHttp)).toThrow(BadRequestException));

  it('checks host and port for the other kinds', () => {
    expect(cleanConfig('sms', { host: 'sms.example.com', port: 443, username: 'u', junk: 1 }, false)).toEqual({ host: 'sms.example.com', port: 443, tls: true, username: 'u' });
    for (const bad of [{ host: 'http://x.com', port: 443 }, { host: 'a b', port: 443 }, { host: 'x.com', port: 0 }, { host: 'x.com' }, { host: 'x.com', port: 443, endpoint: 'http://x.com' }]) {
      expect(() => cleanConfig('crm', bad, false)).toThrow(BadRequestException);
    }
  });
});

describe('signing', () => {
  it('signs the time and the body, so a changed body or time no longer matches', () => {
    const a = signBody('secret', 1700000000, '{"a":1}');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(signBody('secret', 1700000000, '{"a":1}')).toBe(a);
    expect(signBody('secret', 1700000001, '{"a":1}')).not.toBe(a);
    expect(signBody('secret', 1700000000, '{"a":2}')).not.toBe(a);
    expect(signBody('other', 1700000000, '{"a":1}')).not.toBe(a);
  });
});
