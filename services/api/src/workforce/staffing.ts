/** How many agents an hour needs. Pure sums, so they can be tested without a database. */

/** Share of outgoing work an agent can be busy with; the rest is waiting between calls. */
const OUTBOUND_OCCUPANCY = 0.85;

/**
 * Erlang C: the fewest agents that answer `targetPercent` of arriving contacts within `targetSeconds`.
 * `load` is the work arriving in Erlangs (contacts per hour x seconds each / 3600).
 */
export function agentsForQueue(load: number, handleSeconds: number, targetSeconds: number, targetPercent: number): number {
  if (load <= 0 || handleSeconds <= 0) return 0;
  // Erlang B built up one agent at a time, which stays accurate for large numbers
  let b = 1;
  for (let n = 1; n <= 2000; n++) {
    b = (load * b) / (n + load * b);
    if (n <= load) continue;
    const waiting = (n * b) / (n - load * (1 - b));
    const answered = 1 - waiting * Math.exp((-(n - load) * targetSeconds) / handleSeconds);
    if (answered * 100 >= targetPercent) return n;
  }
  return 2000;
}

export interface HourLoad { inbound: number; outbound: number; chats: number }
export interface StaffingRules { callSeconds: number; chatSeconds: number; chatsPerAgent: number; targetSeconds: number; targetPercent: number; shrinkagePercent: number }

/** Agents to roster for one hour: the queue (incoming calls and chats) plus outgoing work, raised for breaks and absence. */
export function agentsForHour(h: HourLoad, r: StaffingRules): number {
  const queue = (h.inbound * r.callSeconds) / 3600 + (h.chats * r.chatSeconds) / 3600 / Math.max(1, r.chatsPerAgent);
  const busy = agentsForQueue(queue, r.callSeconds, r.targetSeconds, r.targetPercent) + (h.outbound * r.callSeconds) / 3600 / OUTBOUND_OCCUPANCY;
  return busy > 0 ? Math.ceil(busy / (1 - Math.min(80, Math.max(0, r.shrinkagePercent)) / 100) - 1e-9) : 0;
}
