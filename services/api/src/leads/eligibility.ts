import { Database, newId, SqlRunner } from '../database/database';
import { normalizeMobile } from './phone';

/**
 * The one stored form of a number on the Do Not Call list and in the consent ledger.
 * Mobile numbers use the lead form (+91…). Other numbers (landlines, other countries without +) are kept as digits.
 * Short numbers such as an internal extension are not a customer's number: they have no key and are never checked.
 */
export function dncKey(raw: string): string | null {
  const text = raw.trim();
  if (!text || !/^[+\d\s().-]+$/.test(text)) return null;
  const mobile = normalizeMobile(text);
  if (mobile) return mobile;
  const digits = text.replace(/\D/g, '');
  return digits.length >= 6 && digits.length <= 15 ? digits : null;
}

export interface Block { code: 'dnc' | 'consent'; reason: string }

/** Why a call to this number must not be placed, or null when it may be. Read-only. */
export async function findBlock(tx: SqlRunner, key: string): Promise<Block | null> {
  if ((await tx.query(`SELECT 1 FROM dnc_numbers WHERE tenant_id = :tenantId AND record_status = 1 AND phone = :p`, { p: key })).length) {
    return { code: 'dnc', reason: 'The number is on the Do Not Call list' };
  }
  const [c] = await tx.query(`SELECT status FROM consents WHERE tenant_id = :tenantId AND phone = :p AND type = 'calling' ORDER BY created_at DESC, id DESC LIMIT 1`, { p: key });
  if (c?.status === 'withdrawn') return { code: 'consent', reason: 'The customer withdrew consent to be called' };
  return null;
}

/** Writes a refused call to the suppression history in its own transaction, so it is kept even though the call request fails. */
export async function logBlockedCall(db: Database, tenantId: string, userId: string, key: string, block: Block, source: string) {
  try {
    await db.withTenant(tenantId, (tx) => tx.execute(
      `INSERT INTO dnc_history (id, tenant_id, phone, action, user_id, detail) VALUES (:id, :tenantId, :p, 'blocked_call', :u, :d)`,
      { id: newId(), p: key, u: userId, d: `${block.reason} (${source})`.slice(0, 300) }));
  } catch { /* the call is refused either way; a failed log line must not turn that into a server error */ }
}
