import { BadRequestException, Controller, Get, Injectable, NotFoundException, Param, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import ExcelJS from 'exceljs';
import type { Response } from 'express';
import type { AuthUser } from '../common/auth/auth.types';
import { CurrentUser, RequirePermissions } from '../common/auth/decorators';
import { Database, SqlRunner } from '../database/database';
import { csvCell } from '../leads/lead-file';

/** Report days are the tenant's local days. Until tenants have their own time zone this is India Standard Time (UTC+5:30). */
const TZ_MINUTES = 330;
const MAX_DAYS = 366;
const MAX_ROWS = 5000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ReportFilters { from?: string; to?: string; campaignId?: string; userId?: string; teamId?: string; dispositionId?: string; q?: string }
export interface Col { key: string; label: string; type?: 'text' | 'number' | 'duration' | 'datetime' | 'percent' }
export interface ReportResult { key: string; title: string; from: string; to: string; columns: Col[]; rows: Record<string, unknown>[]; total: number; truncated: boolean }
interface Range { from: Date; to: Date; fromDay: string; toDay: string }
interface Body { columns: Col[]; rows: Record<string, unknown>[] }
type Run = (tx: SqlRunner, f: ReportFilters, r: Range) => Promise<Body>;

const num = (v: unknown) => Number(v ?? 0);
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v ? String(v) : null);
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);
const today = () => new Date(Date.now() + TZ_MINUTES * 60_000).toISOString().slice(0, 10);

export function parseRange(f: ReportFilters): Range {
  const end = f.to ?? today();
  const start = f.from ?? new Date(Date.parse(`${end}T00:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10);
  const ok = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
  if (!ok(start) || !ok(end)) throw new BadRequestException('Dates must look like 2026-12-31');
  if (start > end) throw new BadRequestException('The start date is after the end date');
  if ((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000 >= MAX_DAYS) throw new BadRequestException(`A report can cover at most ${MAX_DAYS} days`);
  return { from: new Date(Date.parse(`${start}T00:00:00Z`) - TZ_MINUTES * 60_000), to: new Date(Date.parse(`${end}T23:59:59.999Z`) - TZ_MINUTES * 60_000), fromDay: start, toDay: end };
}

function checkIds(f: ReportFilters) {
  for (const k of ['campaignId', 'userId', 'teamId', 'dispositionId'] as const) if (f[k] && !UUID.test(f[k]!)) throw new BadRequestException(`${k} is not valid`);
}

/** Filters on a user column: one agent, or everyone in one team. `col` is the user id column of the query. */
function userFilter(f: ReportFilters, col: string): { sql: string; p: Record<string, unknown> } {
  let sql = '';
  const p: Record<string, unknown> = {};
  if (f.userId) { sql += ` AND ${col} = :uid`; p.uid = f.userId; }
  if (f.teamId) { sql += ` AND ${col} IN (SELECT id FROM users WHERE tenant_id = :tenantId AND team_id = :tid)`; p.tid = f.teamId; }
  return { sql, p };
}

const win = (r: Range) => ({ from: r.from, to: r.to });

// ---------------------------------------------------------------- agents
interface AgentRow { userId: string; agent: string; team: string | null; calls: number; outbound: number; inbound: number; answered: number; talk: number; outcomes: number; converted: number }

async function agentRows(tx: SqlRunner, f: ReportFilters, r: Range): Promise<AgentRow[]> {
  const uf = userFilter(f, 'u.id');
  const users = await tx.query(
    `SELECT u.id, u.display_name, t.name AS team_name FROM users u LEFT JOIN teams t ON t.tenant_id = :tenantId AND t.id = u.team_id
      WHERE u.tenant_id = :tenantId AND u.record_status = 1${uf.sql} ORDER BY u.display_name`, uf.p);
  const calls = new Map((await tx.query(
    `SELECT user_id, COUNT(*) AS calls, SUM(direction = 'outbound') AS ob, SUM(direction = 'inbound') AS ib, SUM(answered_at IS NOT NULL) AS answered,
            COALESCE(SUM(CASE WHEN answered_at IS NOT NULL AND ended_at IS NOT NULL THEN TIMESTAMPDIFF(SECOND, answered_at, ended_at) ELSE 0 END), 0) AS talk
       FROM call_sessions WHERE tenant_id = :tenantId AND user_id IS NOT NULL AND started_at BETWEEN :from AND :to GROUP BY user_id`, win(r))).map((x) => [x.user_id as string, x]));
  const cp: Record<string, unknown> = win(r);
  let cs = '';
  if (f.campaignId) { cs = ' AND h.campaign_id = :cid'; cp.cid = f.campaignId; }
  const outs = new Map((await tx.query(
    `SELECT h.user_id, COUNT(*) AS n, COALESCE(SUM(d.lead_status = 'converted'), 0) AS converted FROM lead_history h
       LEFT JOIN dispositions d ON d.tenant_id = :tenantId AND d.id = h.disposition_id
      WHERE h.tenant_id = :tenantId AND h.kind = 'disposition' AND h.created_at BETWEEN :from AND :to${cs} GROUP BY h.user_id`, cp)).map((x) => [x.user_id as string, x]));
  return users.map((u) => {
    const c = calls.get(u.id); const o = outs.get(u.id);
    return { userId: u.id, agent: u.display_name, team: u.team_name ?? null, calls: num(c?.calls), outbound: num(c?.ob), inbound: num(c?.ib), answered: num(c?.answered), talk: num(c?.talk), outcomes: num(o?.n), converted: num(o?.converted) };
  }).filter((a) => a.calls > 0 || a.outcomes > 0);
}

const AGENT_COLS: Col[] = [
  { key: 'calls', label: 'Calls', type: 'number' }, { key: 'outbound', label: 'Outgoing', type: 'number' }, { key: 'inbound', label: 'Incoming', type: 'number' },
  { key: 'answered', label: 'Answered', type: 'number' }, { key: 'talk', label: 'Talk time', type: 'duration' }, { key: 'avgTalk', label: 'Average talk', type: 'duration' },
  { key: 'outcomes', label: 'Outcomes saved', type: 'number' }, { key: 'converted', label: 'Converted', type: 'number' },
];
const agentCells = (a: { calls: number; outbound: number; inbound: number; answered: number; talk: number; outcomes: number; converted: number }) => ({ ...a, avgTalk: a.answered ? Math.round(a.talk / a.answered) : 0 });

const agentPerformance: Run = async (tx, f, r) => ({
  columns: [{ key: 'agent', label: 'Agent' }, { key: 'team', label: 'Team' }, ...AGENT_COLS],
  rows: (await agentRows(tx, f, r)).map((a) => ({ agent: a.agent, team: a.team ?? '—', ...agentCells(a) })),
});

const teamPerformance: Run = async (tx, f, r) => {
  const by = new Map<string, ReturnType<typeof agentCells> & { agents: number }>();
  for (const a of await agentRows(tx, f, r)) {
    const k = a.team ?? 'No team';
    const t = by.get(k) ?? { calls: 0, outbound: 0, inbound: 0, answered: 0, talk: 0, outcomes: 0, converted: 0, avgTalk: 0, agents: 0 };
    t.calls += a.calls; t.outbound += a.outbound; t.inbound += a.inbound; t.answered += a.answered; t.talk += a.talk; t.outcomes += a.outcomes; t.converted += a.converted; t.agents++;
    by.set(k, t);
  }
  return {
    columns: [{ key: 'team', label: 'Team' }, { key: 'agents', label: 'Active agents', type: 'number' }, ...AGENT_COLS],
    rows: [...by].sort((a, b) => a[0].localeCompare(b[0])).map(([team, t]) => ({ team, ...t, avgTalk: t.answered ? Math.round(t.talk / t.answered) : 0 })),
  };
};

const productivity: Run = async (tx, f, r) => {
  const uf = userFilter(f, 'l.user_id');
  const states = await tx.query(
    `SELECT l.user_id, l.state, SUM(TIMESTAMPDIFF(SECOND, l.started_at, COALESCE(l.ended_at, UTC_TIMESTAMP(3)))) AS secs FROM agent_state_log l
      WHERE l.tenant_id = :tenantId AND l.started_at BETWEEN :from AND :to${uf.sql} GROUP BY l.user_id, l.state`, { ...win(r), ...uf.p });
  const by = new Map<string, Record<string, number>>();
  for (const s of states) { const m = by.get(s.user_id) ?? {}; m[s.state] = num(s.secs); by.set(s.user_id, m); }
  const agents = await agentRows(tx, { ...f, campaignId: undefined }, r);
  const rows: Record<string, unknown>[] = [];
  for (const a of agents) {
    const m = by.get(a.userId); if (!m) continue;
    const loggedIn = Object.entries(m).filter(([k]) => k !== 'logged_out').reduce((x, [, v]) => x + v, 0);
    const onCalls = (m.in_call ?? 0) + (m.ringing ?? 0);
    rows.push({ agent: a.agent, team: a.team ?? '—', loggedIn, available: m.available ?? 0, onCalls, acw: m.after_call_work ?? 0, onBreak: m.break ?? 0, calls: a.calls, perHour: loggedIn ? Math.round((a.calls / (loggedIn / 3600)) * 10) / 10 : 0, occupancy: pct(onCalls + (m.after_call_work ?? 0), loggedIn) });
  }
  return {
    columns: [{ key: 'agent', label: 'Agent' }, { key: 'team', label: 'Team' }, { key: 'loggedIn', label: 'Logged in', type: 'duration' }, { key: 'available', label: 'Available', type: 'duration' },
      { key: 'onCalls', label: 'On calls', type: 'duration' }, { key: 'acw', label: 'After-call work', type: 'duration' }, { key: 'onBreak', label: 'On break', type: 'duration' },
      { key: 'calls', label: 'Calls', type: 'number' }, { key: 'perHour', label: 'Calls per logged-in hour', type: 'number' }, { key: 'occupancy', label: 'Busy share', type: 'percent' }],
    rows,
  };
};

const loginLogout: Run = async (tx, f, r) => {
  const uf = userFilter(f, 'l.user_id');
  const rows = await tx.query(
    `SELECT u.display_name, DATE_FORMAT(DATE_ADD(l.started_at, INTERVAL ${TZ_MINUTES} MINUTE), '%Y-%m-%d') AS day,
            MIN(CASE WHEN l.state <> 'logged_out' THEN l.started_at END) AS first_in, MAX(CASE WHEN l.state = 'logged_out' THEN l.started_at END) AS last_out,
            SUM(CASE WHEN l.state <> 'logged_out' THEN TIMESTAMPDIFF(SECOND, l.started_at, COALESCE(l.ended_at, UTC_TIMESTAMP(3))) ELSE 0 END) AS secs
       FROM agent_state_log l JOIN users u ON u.tenant_id = :tenantId AND u.id = l.user_id
      WHERE l.tenant_id = :tenantId AND l.started_at BETWEEN :from AND :to${uf.sql} GROUP BY u.display_name, day ORDER BY day DESC, u.display_name LIMIT ${MAX_ROWS}`, { ...win(r), ...uf.p });
  return {
    columns: [{ key: 'day', label: 'Day' }, { key: 'agent', label: 'Agent' }, { key: 'firstIn', label: 'First login', type: 'datetime' }, { key: 'lastOut', label: 'Last logout', type: 'datetime' }, { key: 'loggedIn', label: 'Time logged in', type: 'duration' }],
    rows: rows.map((x) => ({ day: x.day, agent: x.display_name, firstIn: iso(x.first_in), lastOut: iso(x.last_out), loggedIn: num(x.secs) })),
  };
};

const breaks: Run = async (tx, f, r) => {
  const uf = userFilter(f, 'l.user_id');
  const rows = await tx.query(
    `SELECT u.display_name, l.started_at, l.ended_at, TIMESTAMPDIFF(SECOND, l.started_at, COALESCE(l.ended_at, UTC_TIMESTAMP(3))) AS secs FROM agent_state_log l
       JOIN users u ON u.tenant_id = :tenantId AND u.id = l.user_id
      WHERE l.tenant_id = :tenantId AND l.state = 'break' AND l.started_at BETWEEN :from AND :to${uf.sql} ORDER BY l.started_at DESC LIMIT ${MAX_ROWS}`, { ...win(r), ...uf.p });
  return {
    columns: [{ key: 'agent', label: 'Agent' }, { key: 'start', label: 'Break started', type: 'datetime' }, { key: 'end', label: 'Break ended', type: 'datetime' }, { key: 'secs', label: 'Length', type: 'duration' }],
    rows: rows.map((x) => ({ agent: x.display_name, start: iso(x.started_at), end: iso(x.ended_at) ?? 'Still on break', secs: num(x.secs) })),
  };
};

// ---------------------------------------------------------------- calls
const callDetail: Run = async (tx, f, r) => {
  const uf = userFilter(f, 's.user_id');
  const rows = await tx.query(
    `SELECT s.started_at, s.direction, s.from_number, s.to_number, s.status, s.answered_at, s.ended_at, s.hangup_cause, u.display_name FROM call_sessions s
       LEFT JOIN users u ON u.tenant_id = :tenantId AND u.id = s.user_id
      WHERE s.tenant_id = :tenantId AND s.started_at BETWEEN :from AND :to${uf.sql} ORDER BY s.started_at DESC LIMIT ${MAX_ROWS}`, { ...win(r), ...uf.p });
  return {
    columns: [{ key: 'at', label: 'Started', type: 'datetime' }, { key: 'agent', label: 'Agent' }, { key: 'direction', label: 'Direction' }, { key: 'from', label: 'From' }, { key: 'to', label: 'To' },
      { key: 'status', label: 'Result' }, { key: 'talk', label: 'Talk time', type: 'duration' }, { key: 'cause', label: 'Ended because' }],
    rows: rows.map((x) => ({ at: iso(x.started_at), agent: x.display_name ?? '—', direction: x.direction === 'inbound' ? 'Incoming' : 'Outgoing', from: x.from_number, to: x.to_number, status: x.status,
      talk: x.answered_at && x.ended_at ? Math.max(0, Math.round((new Date(x.ended_at).getTime() - new Date(x.answered_at).getTime()) / 1000)) : 0, cause: x.hangup_cause ?? '—' })),
  };
};

/** What outgoing calls cost at the company's own rate: every started minute of an answered call is charged, as telephone bills do. */
const callCost: Run = async (tx, f, r) => {
  const uf = userFilter(f, 's.user_id');
  const p: Record<string, unknown> = { ...win(r), ...uf.p };
  const [set] = await tx.query(`SELECT rate_paise FROM report_settings WHERE tenant_id = :tenantId`);
  const paise = num(set?.rate_paise);
  const rows = await tx.query(
    `SELECT u.display_name AS agent, COUNT(*) AS calls,
            SUM(GREATEST(TIMESTAMPDIFF(SECOND, s.answered_at, s.ended_at), 0)) AS talk,
            SUM(CEIL(GREATEST(TIMESTAMPDIFF(SECOND, s.answered_at, s.ended_at), 0) / 60)) AS minutes
       FROM call_sessions s LEFT JOIN users u ON u.tenant_id = :tenantId AND u.id = s.user_id
      WHERE s.tenant_id = :tenantId AND s.direction = 'outbound' AND s.answered_at IS NOT NULL AND s.ended_at IS NOT NULL AND s.started_at BETWEEN :from AND :to${uf.sql}
      GROUP BY s.user_id, u.display_name ORDER BY minutes DESC, u.display_name`, p);
  const rupees = (v: number) => Math.round(v) / 100;
  return {
    columns: [{ key: 'agent', label: 'Agent' }, { key: 'calls', label: 'Answered calls', type: 'number' }, { key: 'talk', label: 'Talk time', type: 'duration' },
      { key: 'minutes', label: 'Billed minutes', type: 'number' }, { key: 'cost', label: 'Cost (₹)', type: 'number' }, { key: 'perCall', label: 'Cost per call (₹)', type: 'number' }],
    rows: rows.map((x) => ({ agent: x.agent ?? '—', calls: num(x.calls), talk: num(x.talk), minutes: num(x.minutes), cost: rupees(num(x.minutes) * paise), perCall: rupees((num(x.minutes) * paise) / num(x.calls)) })),
  };
};

/** Customers' own ratings of calls (1 to 5), as the agent or a supervisor wrote them down. */
const csat: Run = async (tx, f, r) => {
  const uf = userFilter(f, 'c.user_id');
  const rows = await tx.query(
    `SELECT u.display_name AS agent, COUNT(*) AS rated, AVG(x.score) AS average, COALESCE(SUM(x.score >= 4), 0) AS good, COALESCE(SUM(x.score <= 2), 0) AS poor
       FROM call_csat x JOIN call_sessions c ON c.tenant_id = :tenantId AND c.id = x.call_id LEFT JOIN users u ON u.tenant_id = :tenantId AND u.id = c.user_id
      WHERE x.tenant_id = :tenantId AND x.created_at >= :from AND x.created_at <= :to${uf.sql} GROUP BY c.user_id, u.display_name ORDER BY average DESC, rated DESC`, { ...win(r), ...uf.p });
  return {
    columns: [{ key: 'agent', label: 'Agent' }, { key: 'rated', label: 'Calls rated', type: 'number' }, { key: 'average', label: 'Average rating (of 5)', type: 'number' },
      { key: 'good', label: 'Rated 4 or 5', type: 'number' }, { key: 'poor', label: 'Rated 1 or 2', type: 'number' }, { key: 'goodShare', label: 'Satisfied', type: 'percent' }],
    rows: rows.map((x) => ({ agent: x.agent ?? '—', rated: num(x.rated), average: Math.round(num(x.average) * 10) / 10, good: num(x.good), poor: num(x.poor), goodShare: pct(num(x.good), num(x.rated)) })),
  };
};

const hourly: Run = async (tx, f, r) => {
  const uf = userFilter(f, 'user_id');
  const rows = await tx.query(
    `SELECT HOUR(DATE_ADD(started_at, INTERVAL ${TZ_MINUTES} MINUTE)) AS hr, COUNT(*) AS calls, SUM(direction = 'outbound') AS ob, SUM(direction = 'inbound') AS ib, SUM(answered_at IS NOT NULL) AS answered,
            COALESCE(SUM(CASE WHEN answered_at IS NOT NULL AND ended_at IS NOT NULL THEN TIMESTAMPDIFF(SECOND, answered_at, ended_at) ELSE 0 END), 0) AS talk
       FROM call_sessions WHERE tenant_id = :tenantId AND started_at BETWEEN :from AND :to${uf.sql} GROUP BY hr`, { ...win(r), ...uf.p });
  const by = new Map(rows.map((x) => [num(x.hr), x]));
  return {
    columns: [{ key: 'hour', label: 'Hour' }, { key: 'calls', label: 'Calls', type: 'number' }, { key: 'outbound', label: 'Outgoing', type: 'number' }, { key: 'inbound', label: 'Incoming', type: 'number' },
      { key: 'answered', label: 'Answered', type: 'number' }, { key: 'rate', label: 'Answer rate', type: 'percent' }, { key: 'talk', label: 'Talk time', type: 'duration' }],
    rows: Array.from({ length: 24 }, (_, h) => { const x = by.get(h); const calls = num(x?.calls); return { hour: `${String(h).padStart(2, '0')}:00–${String(h).padStart(2, '0')}:59`, calls, outbound: num(x?.ob), inbound: num(x?.ib), answered: num(x?.answered), rate: pct(num(x?.answered), calls), talk: num(x?.talk) }; }),
  };
};

// ---------------------------------------------------------------- leads, campaigns, outcomes, callbacks
const campaignPerformance: Run = async (tx, f, r) => {
  const p: Record<string, unknown> = {};
  let cs = '';
  if (f.campaignId) { cs = ' AND c.id = :cid'; p.cid = f.campaignId; }
  const rows = await tx.query(
    `SELECT c.id, c.name, c.type, c.status, COUNT(l.id) AS leads,
            COALESCE(SUM(l.status IN ('new', 'assigned')), 0) AS untouched, COALESCE(SUM(l.status = 'interested'), 0) AS interested, COALESCE(SUM(l.status = 'converted'), 0) AS converted,
            COALESCE(SUM(l.status = 'not_interested'), 0) AS not_interested, COALESCE(SUM(l.status = 'callback'), 0) AS callback, COALESCE(SUM(l.status IN ('no_answer', 'pending')), 0) AS retry,
            COALESCE(SUM(l.status = 'invalid_number'), 0) AS invalid_n
       FROM campaigns c LEFT JOIN leads l ON l.tenant_id = :tenantId AND l.campaign_id = c.id AND l.record_status = 1 AND l.archived_at IS NULL
      WHERE c.tenant_id = :tenantId AND c.record_status = 1${cs} GROUP BY c.id, c.name, c.type, c.status ORDER BY c.name`, p);
  const outs = new Map((await tx.query(
    `SELECT campaign_id, COUNT(*) AS n FROM lead_history WHERE tenant_id = :tenantId AND kind = 'disposition' AND campaign_id IS NOT NULL AND created_at BETWEEN :from AND :to GROUP BY campaign_id`, win(r))).map((x) => [x.campaign_id as string, num(x.n)]));
  return {
    columns: [{ key: 'name', label: 'Campaign' }, { key: 'type', label: 'Type' }, { key: 'status', label: 'Status' }, { key: 'leads', label: 'Leads', type: 'number' }, { key: 'untouched', label: 'Not yet worked', type: 'number' },
      { key: 'retry', label: 'To retry', type: 'number' }, { key: 'callback', label: 'Callbacks', type: 'number' }, { key: 'interested', label: 'Interested', type: 'number' }, { key: 'converted', label: 'Converted', type: 'number' },
      { key: 'rate', label: 'Conversion', type: 'percent' }, { key: 'notInterested', label: 'Not interested', type: 'number' }, { key: 'invalid', label: 'Invalid numbers', type: 'number' }, { key: 'outcomes', label: 'Outcomes saved in period', type: 'number' }],
    rows: rows.map((x) => ({ name: x.name, type: x.type, status: x.status, leads: num(x.leads), untouched: num(x.untouched), retry: num(x.retry), callback: num(x.callback), interested: num(x.interested), converted: num(x.converted),
      rate: pct(num(x.converted), num(x.leads)), notInterested: num(x.not_interested), invalid: num(x.invalid_n), outcomes: outs.get(x.id) ?? 0 })),
  };
};

const dispositionReport: Run = async (tx, f, r) => {
  const p: Record<string, unknown> = win(r);
  let sql = '';
  if (f.campaignId) { sql += ' AND h.campaign_id = :cid'; p.cid = f.campaignId; }
  if (f.dispositionId) { sql += ' AND h.disposition_id = :did'; p.did = f.dispositionId; }
  const uf = userFilter(f, 'h.user_id');
  const rows = await tx.query(
    `SELECT d.name, d.lead_status, COUNT(*) AS n FROM lead_history h JOIN dispositions d ON d.tenant_id = :tenantId AND d.id = h.disposition_id
      WHERE h.tenant_id = :tenantId AND h.kind = 'disposition' AND h.created_at BETWEEN :from AND :to${sql}${uf.sql} GROUP BY d.id, d.name, d.lead_status ORDER BY n DESC, d.name`, { ...p, ...uf.p });
  const total = rows.reduce((a, x) => a + num(x.n), 0);
  return {
    columns: [{ key: 'name', label: 'Call outcome' }, { key: 'status', label: 'Lead becomes' }, { key: 'count', label: 'Times chosen', type: 'number' }, { key: 'share', label: 'Share', type: 'percent' }],
    rows: rows.map((x) => ({ name: x.name, status: String(x.lead_status).replace(/_/g, ' '), count: num(x.n), share: pct(num(x.n), total) })),
  };
};

const callbackReport: Run = async (tx, f, r) => {
  const uf = userFilter(f, 'b.user_id');
  const p: Record<string, unknown> = { ...win(r), ...uf.p };
  let cs = '';
  if (f.campaignId) { cs = ' AND l.campaign_id = :cid'; p.cid = f.campaignId; }
  const rows = await tx.query(
    `SELECT b.scheduled_at, b.status, b.note, b.completed_at, l.name, l.phone, u.display_name, c.name AS campaign_name FROM callbacks b
       JOIN leads l ON l.tenant_id = :tenantId AND l.id = b.lead_id
       LEFT JOIN users u ON u.tenant_id = :tenantId AND u.id = b.user_id
       LEFT JOIN campaigns c ON c.tenant_id = :tenantId AND c.id = l.campaign_id
      WHERE b.tenant_id = :tenantId AND b.scheduled_at BETWEEN :from AND :to${uf.sql}${cs} ORDER BY b.scheduled_at DESC LIMIT ${MAX_ROWS}`, p);
  const now = Date.now();
  return {
    columns: [{ key: 'at', label: 'Call at', type: 'datetime' }, { key: 'customer', label: 'Customer' }, { key: 'phone', label: 'Phone' }, { key: 'agent', label: 'Agent' }, { key: 'campaign', label: 'Campaign' },
      { key: 'status', label: 'Status' }, { key: 'done', label: 'Closed at', type: 'datetime' }, { key: 'note', label: 'Note' }],
    rows: rows.map((x) => ({ at: iso(x.scheduled_at), customer: x.name, phone: x.phone, agent: x.display_name ?? '—', campaign: x.campaign_name ?? '—',
      status: x.status === 'pending' ? (new Date(x.scheduled_at).getTime() < now ? 'Overdue' : 'Waiting') : x.status === 'done' ? 'Done' : 'Cancelled', done: iso(x.completed_at), note: x.note ?? '—' })),
  };
};

const dncReport: Run = async (tx, _f, r) => {
  const rows = await tx.query(
    `SELECT DATE_FORMAT(DATE_ADD(created_at, INTERVAL ${TZ_MINUTES} MINUTE), '%Y-%m-%d') AS day, SUM(action = 'added') AS added, SUM(action = 'removed') AS removed, SUM(action = 'blocked_call') AS blocked
       FROM dnc_history WHERE tenant_id = :tenantId AND created_at BETWEEN :from AND :to GROUP BY day ORDER BY day DESC`, win(r));
  const [{ n }] = await tx.query(`SELECT COUNT(*) AS n FROM dnc_numbers WHERE tenant_id = :tenantId AND record_status = 1`);
  return {
    columns: [{ key: 'day', label: 'Day' }, { key: 'added', label: 'Numbers added', type: 'number' }, { key: 'removed', label: 'Numbers removed', type: 'number' }, { key: 'blocked', label: 'Calls refused', type: 'number' }, { key: 'onList', label: 'On the list today', type: 'number' }],
    rows: rows.map((x, i) => ({ day: x.day, added: num(x.added), removed: num(x.removed), blocked: num(x.blocked), onList: i === 0 ? num(n) : '' })),
  };
};

export const REPORTS: { key: string; title: string; description: string; filters: (keyof ReportFilters)[]; run: Run }[] = [
  { key: 'agent-performance', title: 'Agent performance', description: 'Calls, talk time and outcomes for each agent.', filters: ['userId', 'teamId', 'campaignId'], run: agentPerformance },
  { key: 'team-performance', title: 'Team performance', description: 'The same figures added up for each team.', filters: ['teamId', 'campaignId'], run: teamPerformance },
  { key: 'campaign-performance', title: 'Campaign performance', description: 'How each campaign\'s leads stand and how many were converted.', filters: ['campaignId'], run: campaignPerformance },
  { key: 'call-detail', title: 'Call detail', description: 'Every call, one row each.', filters: ['userId', 'teamId'], run: callDetail },
  { key: 'call-cost', title: 'Call costs', description: 'What outgoing calls cost at your rate per minute, for each agent.', filters: ['userId', 'teamId'], run: callCost },
  { key: 'disposition', title: 'Call outcomes', description: 'How often each call outcome was chosen.', filters: ['campaignId', 'userId', 'teamId', 'dispositionId'], run: dispositionReport },
  { key: 'callbacks', title: 'Callbacks', description: 'Callbacks that were set, done, cancelled or missed.', filters: ['userId', 'teamId', 'campaignId'], run: callbackReport },
  { key: 'dnc', title: 'Do Not Call', description: 'Numbers added and removed, and calls that were refused.', filters: [], run: dncReport },
  { key: 'login-logout', title: 'Agent login and logout', description: 'When each agent logged in and out, and for how long.', filters: ['userId', 'teamId'], run: loginLogout },
  { key: 'breaks', title: 'Breaks', description: 'Every break an agent took.', filters: ['userId', 'teamId'], run: breaks },
  { key: 'csat', title: 'Customer satisfaction', description: 'How customers rated calls, for each agent.', filters: ['userId', 'teamId'], run: csat },
  { key: 'hourly-calls', title: 'Calls by hour', description: 'When calls happen during the day.', filters: ['userId', 'teamId'], run: hourly },
  { key: 'productivity', title: 'Productivity', description: 'Where each agent\'s logged-in time went.', filters: ['userId', 'teamId'], run: productivity },
];

const hms = (s: number) => `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
/** What a cell looks like in an exported file. */
export function cellText(col: Col, v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  if (col.type === 'duration') return hms(Number(v));
  if (col.type === 'percent') return `${v}%`;
  if (col.type === 'datetime') return new Date(String(v)).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
  return String(v);
}

@Injectable()
export class ReportsService {
  constructor(private readonly db: Database) {}

  catalog() { return REPORTS.map(({ key, title, description, filters }) => ({ key, title, description, filters })); }

  async run(actor: AuthUser, key: string, f: ReportFilters): Promise<ReportResult> {
    const def = REPORTS.find((x) => x.key === key);
    if (!def) throw new NotFoundException('Unknown report');
    checkIds(f);
    const range = parseRange(f);
    const body = await this.db.withTenant(actor.tenantId, (tx) => def.run(tx, f, range));
    const needle = f.q?.trim().toLowerCase();
    const rows = needle ? body.rows.filter((r) => Object.values(r).some((v) => String(v ?? '').toLowerCase().includes(needle))) : body.rows;
    return { key, title: def.title, from: range.fromDay, to: range.toDay, columns: body.columns, rows: rows.slice(0, MAX_ROWS), total: rows.length, truncated: rows.length > MAX_ROWS };
  }

  async csv(actor: AuthUser, key: string, f: ReportFilters) {
    const r = await this.run(actor, key, f);
    const lines = [r.columns.map((c) => csvCell(c.label)).join(','), ...r.rows.map((row) => r.columns.map((c) => csvCell(cellText(c, row[c.key]))).join(','))];
    return { buffer: Buffer.from(`\uFEFF${lines.join('\r\n')}\r\n`, 'utf8'), filename: `${key}_${r.from}_${r.to}.csv`, type: 'text/csv; charset=utf-8' };
  }

  async xlsx(actor: AuthUser, key: string, f: ReportFilters) {
    const r = await this.run(actor, key, f);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(r.title.slice(0, 30));
    ws.addRow([`${r.title}: ${r.from} to ${r.to}`]).font = { bold: true };
    ws.addRow([]);
    ws.addRow(r.columns.map((c) => c.label)).font = { bold: true };
    for (const row of r.rows) ws.addRow(r.columns.map((c) => { const t = cellText(c, row[c.key]); return /^[=+\-@]/.test(t) ? `'${t}` : c.type === 'number' ? Number(row[c.key] ?? 0) : t; }));
    r.columns.forEach((c, i) => { ws.getColumn(i + 1).width = Math.max(12, c.label.length + 4); });
    return { buffer: Buffer.from(await wb.xlsx.writeBuffer()), filename: `${key}_${r.from}_${r.to}.xlsx`, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
  }
}

@ApiTags('reports')
@ApiBearerAuth()
@Controller({ path: 'reports', version: '1' })
export class ReportsController {
  constructor(private readonly svc: ReportsService) {}

  @Get() @RequirePermissions('reports:read')
  catalog() { return this.svc.catalog(); }

  @Get(':key') @RequirePermissions('reports:read')
  run(@CurrentUser() u: AuthUser, @Param('key') key: string, @Query() q: ReportFilters) { return this.svc.run(u, key, q); }

  @Get(':key/export') @RequirePermissions('reports:export')
  async export(@CurrentUser() u: AuthUser, @Param('key') key: string, @Query() q: ReportFilters & { format?: string }, @Res({ passthrough: true }) res: Response) {
    if (q.format !== 'csv' && q.format !== 'xlsx') throw new BadRequestException('format must be csv or xlsx');
    const f = await (q.format === 'csv' ? this.svc.csv(u, key, q) : this.svc.xlsx(u, key, q));
    res.set({ 'Content-Type': f.type, 'Content-Disposition': `attachment; filename="${f.filename}"`, 'Cache-Control': 'no-store' });
    return new StreamableFile(f.buffer);
  }
}

