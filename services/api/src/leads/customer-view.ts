import { Row, SqlRunner } from '../database/database';
import type { CustomerView, CustomerViewItem } from '@dialer/shared-types';

const DAYS = 365;
const SHOWN = 200;

/** A mobile number as the call log and the chat form may have written it: +91…, 91…, the ten digits, or 0 before them. */
export function numberForms(phones: string[]): string[] {
  const out = new Set<string>();
  for (const p of phones) {
    out.add(p);
    const m = /^\+91(\d{10})$/.exec(p);
    if (m) { out.add(`91${m[1]}`); out.add(m[1]); out.add(`0${m[1]}`); }
  }
  return [...out];
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const secs = (a: Date | null, b: Date | null) => (a && b ? Math.max(0, Math.round((b.getTime() - a.getTime()) / 1000)) : 0);

/**
 * Everything the company has with one customer as one timeline: the calls to and from any of their numbers, the chats they started with
 * one of their numbers or their e-mail address, their callbacks, and what was written on the lead (notes, outcomes, changes). Read-only.
 * The call, chat and callback lines never carry a number, so hiding numbers still holds.
 */
export async function customerView(tx: SqlRunner, lead: Row): Promise<CustomerView> {
  const extra = await tx.query(`SELECT phone FROM lead_numbers WHERE tenant_id = :tenantId AND lead_id = :id`, { id: lead.id });
  const forms = numberForms([lead.phone as string, ...extra.map((r) => r.phone as string)]);
  const since = new Date(Date.now() - DAYS * 86_400_000);

  const calls = await tx.query(
    `SELECT c.id, c.direction, c.started_at, c.answered_at, c.ended_at, u.display_name AS agent
       FROM call_sessions c LEFT JOIN users u ON u.tenant_id = :tenantId AND u.id = c.user_id
      WHERE c.tenant_id = :tenantId AND c.direction IN ('inbound', 'outbound') AND c.started_at >= :since
        AND (c.from_number IN (:f) OR c.to_number IN (:f))
      ORDER BY c.started_at DESC LIMIT 200`, { f: forms, since });

  // a number may have been typed with spaces, dashes or brackets; an e-mail address is compared as written
  const chats = await tx.query(
    `SELECT s.id, s.created_at, s.closed_at, s.rating, s.first_reply_at, u.display_name AS agent
       FROM chat_sessions s LEFT JOIN users u ON u.tenant_id = :tenantId AND u.id = s.agent_id
      WHERE s.tenant_id = :tenantId AND s.created_at >= :since AND (LOWER(TRIM(s.visitor_contact)) = :email OR REPLACE(REPLACE(REPLACE(REPLACE(s.visitor_contact, ' ', ''), '-', ''), '(', ''), ')', '') IN (:f))
      ORDER BY s.created_at DESC LIMIT 100`, { email: lead.email ? String(lead.email).toLowerCase() : '', f: forms, since });

  const callbacks = await tx.query(
    `SELECT b.id, b.scheduled_at, b.status, b.note, u.display_name AS agent
       FROM callbacks b LEFT JOIN users u ON u.tenant_id = :tenantId AND u.id = b.user_id
      WHERE b.tenant_id = :tenantId AND b.lead_id = :id ORDER BY b.scheduled_at DESC LIMIT 50`, { id: lead.id });

  // callbacks are already listed from their own table
  const history = await tx.query(
    `SELECT h.id, h.summary, h.created_at, u.display_name AS agent
       FROM lead_history h LEFT JOIN users u ON u.tenant_id = :tenantId AND u.id = h.user_id
      WHERE h.tenant_id = :tenantId AND h.lead_id = :id AND h.kind <> 'callback'
      ORDER BY h.created_at DESC, h.id DESC LIMIT 200`, { id: lead.id });

  let answered = 0, talk = 0, missed = 0;
  const items: (CustomerViewItem & { t: number })[] = [];
  for (const c of calls) {
    const sec = secs(c.answered_at as Date | null, c.ended_at as Date | null);
    const got = !!c.answered_at;
    if (got) { answered += 1; talk += sec; } else if (c.direction === 'inbound') missed += 1;
    const who = c.agent ? ` with ${c.agent}` : '';
    const text = c.direction === 'inbound'
      ? (got ? `Called us, answered${who}, ${clock(sec)}` : 'Called us, not answered')
      : (got ? `We called${who}, answered, ${clock(sec)}` : `We called${who}, not answered`);
    items.push({ kind: 'call', id: c.id as string, at: (c.started_at as Date).toISOString(), summary: text, t: (c.started_at as Date).getTime() });
  }
  let rated = 0, ratingSum = 0;
  for (const s of chats) {
    if (s.rating != null) { rated += 1; ratingSum += Number(s.rating); }
    const text = `Chat${s.agent ? ` with ${s.agent}` : ''}${s.first_reply_at ? '' : ', no reply'}${s.rating != null ? `, rated ${s.rating} of 5` : ''}`;
    items.push({ kind: 'chat', id: s.id as string, at: (s.created_at as Date).toISOString(), summary: text, t: (s.created_at as Date).getTime() });
  }
  for (const b of callbacks) {
    const text = `Callback ${b.status === 'pending' ? 'planned' : b.status}${b.agent ? ` for ${b.agent}` : ''}${b.note ? `: ${b.note}` : ''}`;
    items.push({ kind: 'callback', id: b.id as string, at: (b.scheduled_at as Date).toISOString(), summary: text, t: (b.scheduled_at as Date).getTime() });
  }
  for (const h of history) {
    const at = h.created_at as Date;
    items.push({ kind: 'history', id: h.id as string, at: at.toISOString(), summary: `${h.summary}${h.agent ? ` (${h.agent})` : ''}`, t: at.getTime() });
  }
  items.sort((a, b) => b.t - a.t);
  // "first" and "last contact" are about the customer: writing on the lead is not contact
  const past = items.filter((i) => i.kind !== 'history' && i.t <= Date.now());

  return {
    days: DAYS,
    calls: { total: calls.length, answered, missedIncoming: missed, talkSeconds: talk },
    chats: { total: chats.length, rated, averageRating: rated ? Math.round((ratingSum / rated) * 10) / 10 : null },
    callbacks: { pending: callbacks.filter((b) => b.status === 'pending').length },
    firstContact: past.length ? past[past.length - 1].at : null,
    lastContact: past.length ? past[0].at : null,
    recent: items.slice(0, SHOWN).map(({ t: _t, ...rest }) => rest),
  };
}
