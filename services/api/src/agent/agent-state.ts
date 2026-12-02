import { AGENT_STATES, type AgentState } from '@dialer/shared-types';
import { newId, SqlRunner } from '../database/database';

export { AGENT_STATES };
export type { AgentState };

/**
 * What an agent may set by hand. The call states (ringing, in a call, after-call work) are set by the server from call events,
 * never by the agent: a person cannot claim to be "in a call" or leave one by choosing a state.
 */
export function canSetManually(from: AgentState, to: AgentState): boolean {
  if (from === 'ringing' || from === 'in_call') return false; // finish the call first
  if (to === 'logged_out' || to === 'offline') return true;
  if (to === 'available') return true; // login, back from break, end of after-call work
  if (to === 'break') return from === 'available' || from === 'after_call_work';
  return false; // ringing / in_call / after_call_work are not chosen
}

export async function currentState(tx: SqlRunner, userId: string): Promise<{ state: AgentState; since: Date } | null> {
  const [r] = await tx.query(`SELECT state, since FROM agent_states WHERE tenant_id = :tenantId AND user_id = :u`, { u: userId });
  return r ? { state: r.state, since: r.since } : null;
}

/** Writes the new state and keeps the log: the open entry is closed and a new one opened. Same state again does nothing. */
export async function writeState(tx: SqlRunner, userId: string, state: AgentState): Promise<void> {
  const cur = await currentState(tx, userId);
  if (cur?.state === state) return;
  await tx.execute(
    `INSERT INTO agent_states (tenant_id, user_id, state, since) VALUES (:tenantId, :u, :s, UTC_TIMESTAMP(3))
     ON DUPLICATE KEY UPDATE state = VALUES(state), since = VALUES(since)`, { u: userId, s: state });
  await tx.execute(`UPDATE agent_state_log SET ended_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND user_id = :u AND ended_at IS NULL`, { u: userId });
  await tx.execute(`INSERT INTO agent_state_log (id, tenant_id, user_id, state, started_at) VALUES (:id, :tenantId, :u, :s, UTC_TIMESTAMP(3))`, { id: newId(), u: userId, s: state });
}

/**
 * Follows a call as the call server confirms it. Only an agent who is working in the console (state is not logged out / offline)
 * is moved; someone who just uses the softphone has no state to change.
 */
export async function applyCallEvent(tx: SqlRunner, userId: string, event: 'ringing' | 'answered' | 'completed' | 'failed'): Promise<void> {
  const cur = await currentState(tx, userId);
  if (!cur || cur.state === 'logged_out' || cur.state === 'offline') return;
  if (event === 'ringing') return writeState(tx, userId, 'ringing');
  if (event === 'answered') return writeState(tx, userId, 'in_call');
  if (cur.state === 'ringing' || cur.state === 'in_call') return writeState(tx, userId, 'after_call_work');
}
