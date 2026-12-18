import type { SqlRunner } from '../database/database';
import { newId } from '../database/database';

/*
 * Dialing rules of a campaign, kept in one place so every way of choosing "who to call next" applies the same ones.
 * An attempt is a call outcome the agent recorded for a lead. A rule left empty does not apply.
 */

/** The statuses of a lead that is still waiting to be reached. */
export const OPEN_STATUSES = ['new', 'assigned', 'pending', 'no_answer'] as const;
export const OPEN_SQL = OPEN_STATUSES.map((s) => `'${s}'`).join(', ');

/** The day a campaign counts "per day" in: the tenant's local date, India Standard Time until tenants have their own zone. */
export const istDay = (now = Date.now()) => new Date(now + 330 * 60_000).toISOString().slice(0, 10);

/**
 * True when the lead may be offered now under its campaign's rules. Needs :today. The campaign is `c`, possibly missing (a lead in
 * no campaign has no rules).
 */
export const RULES_ALLOW = `(c.id IS NULL OR (
  (c.max_attempts IS NULL OR l.attempts < c.max_attempts)
  AND (c.max_days_after_first IS NULL OR l.first_attempt_at IS NULL OR l.first_attempt_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL c.max_days_after_first DAY))
  AND (c.min_gap_minutes IS NULL OR l.last_attempt_at IS NULL OR l.last_attempt_at <= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL c.min_gap_minutes MINUTE))
  AND (c.max_attempts_per_day IS NULL OR l.day_attempts_on IS NULL OR l.day_attempts_on <> :today OR l.day_attempts < c.max_attempts_per_day)))`;

/** True when a lead has used up what its campaign allows for good (not only for today). */
export const RULES_EXHAUSTED = `((c.max_attempts IS NOT NULL AND l.attempts >= c.max_attempts)
  OR (c.max_days_after_first IS NOT NULL AND l.first_attempt_at IS NOT NULL AND l.first_attempt_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL c.max_days_after_first DAY)))`;

/**
 * Leads that have used up their campaign's attempts or days leave the queue: they become "expired" or "failed", as the campaign says,
 * with a line in their history. Callbacks promised to a customer are not touched. Returns how many were retired.
 */
export async function retireExhausted(tx: SqlRunner): Promise<number> {
  const rows = await tx.query(
    `SELECT l.id, c.when_exhausted AS w, l.attempts FROM leads l JOIN campaigns c ON c.tenant_id = :tenantId AND c.id = l.campaign_id
      WHERE l.tenant_id = :tenantId AND l.record_status = 1 AND l.archived_at IS NULL AND l.status IN (${OPEN_SQL}) AND c.status = 'active' AND c.record_status = 1 AND ${RULES_EXHAUSTED}
      LIMIT 200`);
  for (const r of rows) {
    const to = r.w === 'failed' ? 'failed' : 'expired';
    const done = await tx.execute(`UPDATE leads SET status = :s WHERE tenant_id = :tenantId AND id = :id AND status IN (${OPEN_SQL})`, { id: r.id, s: to });
    if (done.affectedRows === 1) {
      await tx.execute(`INSERT INTO lead_history (id, tenant_id, lead_id, kind, user_id, summary) VALUES (:id, :tenantId, :l, :k, NULL, :s)`,
        { id: newId(), l: r.id, k: to, s: `Taken off the calling list: the campaign's limit was reached after ${Number(r.attempts)} attempt${Number(r.attempts) === 1 ? '' : 's'}` });
    }
  }
  return rows.length;
}

/** Counts one more attempt on a lead, today's count starting again on a new day. */
export async function countAttempt(tx: SqlRunner, leadId: string) {
  await tx.execute(
    `UPDATE leads SET attempts = attempts + 1, first_attempt_at = COALESCE(first_attempt_at, UTC_TIMESTAMP(3)), last_attempt_at = UTC_TIMESTAMP(3),
        day_attempts = IF(day_attempts_on = :today, day_attempts + 1, 1), day_attempts_on = :today
      WHERE tenant_id = :tenantId AND id = :id`, { id: leadId, today: istDay() });
}
