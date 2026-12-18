import type { QaCriterion } from '@dialer/shared-types';
import type { SqlRunner } from '../database/database';
import { measure } from '../transcription/analysis';
import { customerMood, scoreCall } from './scoring';

const num = (v: unknown) => Number(v ?? 0);

/** The company's scorecard, in its order. */
export async function loadCriteria(tx: SqlRunner): Promise<QaCriterion[]> {
  return (await tx.query(`SELECT name, kind, phrases, place, seconds, min_value, max_value, weight FROM qa_criteria WHERE tenant_id = :tenantId ORDER BY sort_order, created_at, id`)).map((r) => ({
    name: r.name as string, kind: r.kind, phrases: String(r.phrases ?? '').split('\n').filter(Boolean), place: r.place, seconds: r.seconds === null ? null : num(r.seconds),
    min: r.min_value === null ? null : num(r.min_value), max: r.max_value === null ? null : num(r.max_value), weight: num(r.weight),
  }));
}

/**
 * Scores one call with the scorecard as it is now and keeps the result, replacing an earlier score. `by` is the person who asked for
 * it, or null when the system did it as the call ended. Says why when it could not.
 */
export async function scoreAndStore(tx: SqlRunner, by: string | null, callId: string): Promise<{ score: number } | 'no_scorecard' | 'no_call' | 'no_text'> {
  const criteria = await loadCriteria(tx);
  if (!criteria.length) return 'no_scorecard';
  const [call] = await tx.query(`SELECT user_id FROM call_sessions WHERE tenant_id = :tenantId AND id = :c`, { c: callId });
  if (!call) return 'no_call';
  const rows = await tx.query(`SELECT speaker, start_ms, end_ms, text FROM call_transcript_lines WHERE tenant_id = :tenantId AND call_session_id = :c ORDER BY start_ms, sequence`, { c: callId });
  if (!rows.length) return 'no_text';
  const lines = rows.map((l) => ({ speaker: l.speaker as string, startMs: num(l.start_ms), endMs: num(l.end_ms), text: l.text as string }));
  const { score, results } = scoreCall(criteria, lines, measure(lines));
  const mood = customerMood(lines);
  await tx.execute(
    `INSERT INTO qa_evaluations (tenant_id, call_session_id, user_id, score, sentiment, positive_words, negative_words, results, evaluated_by, evaluated_at)
     VALUES (:tenantId, :c, :u, :s, :m, :p, :n, :r, :by, UTC_TIMESTAMP(3))
     ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), score = VALUES(score), sentiment = VALUES(sentiment), positive_words = VALUES(positive_words), negative_words = VALUES(negative_words),
       results = VALUES(results), evaluated_by = VALUES(evaluated_by), evaluated_at = VALUES(evaluated_at)`,
    { c: callId, u: call.user_id ?? null, s: score, m: mood.sentiment, p: mood.positive, n: mood.negative, r: JSON.stringify(results), by });
  return { score };
}

/**
 * When the company has asked for it (Security, "Score calls as soon as they end"), scores a call that has ended and has a transcript.
 * It runs when the call ends and again when the last lines of the transcript arrive after it, so the score always reflects the whole
 * call. Whatever goes wrong here must never break the call or the saving of its words, so it is only noted.
 */
export async function autoScoreCall(tx: SqlRunner, callId: string): Promise<void> {
  try {
    const [on] = await tx.query(`SELECT auto_score_calls FROM security_settings WHERE tenant_id = :tenantId`);
    if (!on?.auto_score_calls) return;
    const [call] = await tx.query(`SELECT ended_at FROM call_sessions WHERE tenant_id = :tenantId AND id = :c`, { c: callId });
    if (!call?.ended_at) return;
    await scoreAndStore(tx, null, callId);
  } catch { /* scoring is an extra: the call and its transcript are already safe */ }
}
