import { isIP } from 'node:net';

/** True for an address that is not on the public internet: loopback, private ranges, link-local (cloud metadata), carrier NAT, unspecified and multicast. */
export function isPrivateAddress(ip: string): boolean {
  if (ip.includes(':')) {
    const v6 = ip.toLowerCase();
    if (v6 === '::' || v6 === '::1') return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v6);
    if (mapped) return isPrivateAddress(mapped[1]);
    return /^(fc|fd|fe[89ab]|ff)/.test(v6);
  }
  const [a, b] = ip.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || a >= 224;
}

export class BlockedTargetError extends Error {}

/**
 * A DNS lookup for http.request / net.connect that refuses private addresses at the moment of connecting,
 * `allowPrivate` is for development and tests only (WEBHOOK_ALLOW_PRIVATE=true).
 * A name therefore cannot answer "public" first and "private" when the connection is made.
 */
export function guardedLookup(allowPrivate: boolean) {
  return (host: string, options: { all?: boolean; family?: number }, cb: (err: Error | null, address?: unknown, family?: number) => void) => {
    const done = (addrs: { address: string; family: number }[]) => {
      if (!allowPrivate && (!addrs.length || addrs.some((a) => isPrivateAddress(a.address)))) return cb(new BlockedTargetError('This address is on a private network and cannot be used'));
      return options.all ? cb(null, addrs) : cb(null, addrs[0].address, addrs[0].family);
    };
    if (isIP(host)) return done([{ address: host, family: isIP(host) }]);
    import('node:dns').then(({ lookup: l }) => l(host, { all: true, family: options.family }, (err, addrs) => (err ? cb(err) : done(addrs)))).catch((e) => cb(e as Error));
  };
}
