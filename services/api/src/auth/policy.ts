import { BadRequestException } from '@nestjs/common';
import { BlockList, isIP } from 'node:net';
import { normaliseIp } from '../audit/audit.service';
import type { SqlRunner } from '../database/database';

/** A company's rules for signing in, beyond two-step login. Defaults are the behaviour from before these rules existed. */
export interface SecurityPolicy {
  /** sign out after this many minutes without activity; 0 = never */
  idleMinutes: number;
  /** addresses or ranges people may sign in from; empty = anywhere */
  allowlist: string[];
  passwordMinLength: number;
  /** a password must be changed after this many days; 0 = never */
  passwordMaxAgeDays: number;
}

export const IDLE_CHOICES = [0, 15, 30, 60, 120, 240, 480];
export const MAX_AGE_CHOICES = [0, 30, 60, 90, 180, 365];
export const MAX_ALLOWLIST = 100;
/** a session whose browser stopped renewing it is ended this long after the inactivity limit (an access token lasts up to 15 minutes) */
export const IDLE_MARGIN_MINUTES = 15;

export async function readPolicy(tx: SqlRunner): Promise<SecurityPolicy> {
  const [r] = await tx.query(`SELECT idle_minutes, ip_allowlist, password_min_length, password_max_age_days FROM security_settings WHERE tenant_id = :tenantId`);
  return {
    idleMinutes: Number(r?.idle_minutes ?? 0),
    allowlist: parseAllowlist(String(r?.ip_allowlist ?? '')).entries,
    passwordMinLength: Math.max(12, Number(r?.password_min_length ?? 12)),
    passwordMaxAgeDays: Number(r?.password_max_age_days ?? 0),
  };
}

/** One address or range (203.0.113.7, 203.0.113.0/24, 2001:db8::/32), or null if it is not one. */
function entry(raw: string): { net: string; prefix?: number; type: 'ipv4' | 'ipv6' } | null {
  const [addr, bits, extra] = raw.split('/');
  if (extra !== undefined) return null;
  const v = isIP(addr);
  if (!v) return null;
  const type = v === 4 ? 'ipv4' : 'ipv6';
  if (bits === undefined) return { net: addr, type };
  if (!/^\d{1,3}$/.test(bits) || Number(bits) > (v === 4 ? 32 : 128)) return null;
  return { net: addr, prefix: Number(bits), type };
}

/** The list as typed (commas, spaces or new lines between entries), checked. */
export function parseAllowlist(text: string): { entries: string[]; bad: string[] } {
  const parts = [...new Set(text.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean))];
  const entries: string[] = [];
  const bad: string[] = [];
  for (const p of parts) (entry(p) ? entries : bad).push(p);
  return { entries, bad };
}

/** Whether an address is allowed by the list. An empty list allows everyone; an unknown address is not allowed by a list. */
export function ipAllowed(list: string[], rawIp: string | null | undefined): boolean {
  if (!list.length) return true;
  const ip = normaliseIp(rawIp ?? undefined);
  const v = ip ? isIP(ip) : 0;
  if (!ip || !v) return false;
  const block = new BlockList();
  for (const e of list.map(entry)) {
    if (!e) continue;
    if (e.prefix === undefined) block.addAddress(e.net, e.type);
    else block.addSubnet(e.net, e.prefix, e.type);
  }
  return block.check(ip, v === 4 ? 'ipv4' : 'ipv6');
}

export const ADDRESS_REFUSED = 'Your company allows sign-in only from its own network, and this address is not on its list.';

/** A new password must meet the company's minimum length (the API already asks for 12 characters, a letter and a digit). */
export function assertPasswordRule(policy: SecurityPolicy, password: string): void {
  if (password.length < policy.passwordMinLength) throw new BadRequestException(`Your company asks for passwords of at least ${policy.passwordMinLength} characters`);
}

/** Whether a password set at this time is older than the company allows. */
export function passwordExpired(policy: SecurityPolicy, changedAt: Date | null, nowMs = Date.now()): boolean {
  return policy.passwordMaxAgeDays > 0 && !!changedAt && nowMs - changedAt.getTime() > policy.passwordMaxAgeDays * 86_400_000;
}
