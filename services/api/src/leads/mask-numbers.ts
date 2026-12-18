import type { AuthUser } from '../common/auth/auth.types';
import type { SqlRunner } from '../database/database';

/*
 * Hiding customers' phone numbers from agents, when the company has asked for it (Security, "Hide customers' phone numbers from
 * agents"). A number is shown with its middle digits replaced by dots. Supervisors and administrators (anyone who may see every
 * agent's calls) always see full numbers. The softphone must still be given a number at the moment of a call, since the browser
 * places the call: that is done only when the agent presses Call, and each time is written to the audit log.
 */

/** +919876543210 becomes +919•••••210; 9876543210 becomes 98•••••210. A short number (an extension) is left alone. */
export function maskNumber(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).replace(/\s+/g, '');
  if (s.length <= 6) return s;
  const head = s.startsWith('+') ? 4 : 2;
  return `${s.slice(0, head)}${'•'.repeat(s.length - head - 3)}${s.slice(-3)}`;
}

export interface Masker {
  (raw: string | null | undefined): string | null;
  /** true when numbers are being hidden from this person */
  active: boolean;
}

const same = Object.assign((raw: string | null | undefined) => (raw === null || raw === undefined ? null : String(raw)), { active: false }) as Masker;

/** What to show this person: the number as it is, or hidden. One lookup per request. */
export async function numberMasker(tx: SqlRunner, actor: AuthUser): Promise<Masker> {
  if (actor.permissions.has('calls:read_all') || actor.isPlatformAdmin) return same;
  const [s] = await tx.query(`SELECT mask_numbers FROM security_settings WHERE tenant_id = :tenantId`);
  return s?.mask_numbers ? Object.assign((raw: string | null | undefined) => maskNumber(raw), { active: true }) as Masker : same;
}
