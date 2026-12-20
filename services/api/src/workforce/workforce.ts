import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import type { WorkforceForecast, WorkforceMyShift, WorkforceToday, WorkforceTodayRow, WorkforceWeek } from '@dialer/shared-types';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsUUID, Matches } from 'class-validator';
import ExcelJS from 'exceljs';
import type { Response } from 'express';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { Database, newId, SqlRunner } from '../database/database';
import { agentsForHour } from './staffing';

/** Days and hours are the tenant's local ones: India Standard Time until tenants have their own zone. */
const TZ_MINUTES = 330;
const DAY = 86_400_000;
/** A call or chat with no history yet is assumed to take this long. */
const DEFAULT_CALL_SECONDS = 240;
const DEFAULT_CHAT_SECONDS = 420;
/** Longer than this was forgotten, not worked: an agent left in after-call work, or a call or chat never closed. Such ones are left out of the averages. */
const MAX_TALK_SECONDS = 4 * 3600;
const MAX_WRAP_SECONDS = 30 * 60;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const num = (v: unknown) => Number(v ?? 0);
/** The moment a local day and time happen. */
const at = (day: string, time = '00:00') => new Date(Date.parse(`${day}T${time}:00Z`) - TZ_MINUTES * 60_000);
const local = (d: Date) => new Date(d.getTime() + TZ_MINUTES * 60_000).toISOString();
const dayOf = (d: Date) => local(d).slice(0, 10);
const timeOf = (d: Date) => local(d).slice(11, 16);
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const weekDays = (from: string) => Array.from({ length: 7 }, (_, i) => addDays(from, i));

function checkDay(v: string | undefined): string {
  if (!v || !DATE.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`)) || addDays(v, 0) !== v) throw new BadRequestException('Dates must look like 2026-12-31');
  return v;
}
function within(v: string | undefined, fallback: number, min: number, max: number): number {
  const n = v === undefined || v === '' ? fallback : Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new BadRequestException(`A number between ${min} and ${max} is needed`);
  return n;
}

export class AddShiftsDto {
  @ApiProperty() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsUUID(undefined, { each: true }) userIds: string[];
  @ApiProperty({ description: 'local dates, YYYY-MM-DD' }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(31) @Matches(DATE, { each: true }) days: string[];
  @ApiProperty({ description: 'HH:MM' }) @Matches(TIME) start: string;
  @ApiProperty({ description: 'HH:MM; at or before the start means it ends the next day' }) @Matches(TIME) end: string;
}
export class CopyWeekDto {
  @ApiProperty({ description: 'first day of the week to fill' }) @Matches(DATE) from: string;
}

export interface ForecastQuery { from?: string; weeks?: string; targetSeconds?: string; targetPercent?: string; shrinkage?: string }
interface Span { userId: string; start: Date; end: Date }

/** Planned shifts, the staff each hour is likely to need, and who is at work against the plan. */
@Injectable()
export class WorkforceService {
  constructor(private readonly db: Database, private readonly audit: AuditService) {}

  /** People who take calls and chats. */
  private async agents(tx: SqlRunner) {
    const rows = await tx.query(
      `SELECT u.id, u.display_name, t.name AS team_name FROM users u LEFT JOIN teams t ON t.tenant_id = :tenantId AND t.id = u.team_id
        WHERE u.tenant_id = :tenantId AND u.record_status = 1 AND u.status = 'active'
          AND EXISTS (SELECT 1 FROM user_roles ur JOIN role_permissions rp ON rp.role_id = ur.role_id AND rp.tenant_id = :tenantId
                       WHERE ur.tenant_id = :tenantId AND ur.user_id = u.id AND rp.permission_key = 'calls:make')
        ORDER BY u.display_name`);
    return rows.map((r) => ({ id: r.id as string, name: r.display_name as string, team: (r.team_name as string) ?? null }));
  }

  private async shiftsBetween(tx: SqlRunner, from: Date, to: Date) {
    return tx.query(`SELECT id, user_id, start_at, end_at FROM shifts WHERE tenant_id = :tenantId AND start_at >= :from AND start_at < :to ORDER BY start_at`, { from, to });
  }

  week(actor: AuthUser, fromDay?: string): Promise<WorkforceWeek> {
    const from = checkDay(fromDay);
    return this.db.withTenant(actor.tenantId, async (tx) => ({
      from, days: weekDays(from), agents: await this.agents(tx),
      shifts: (await this.shiftsBetween(tx, at(from), at(addDays(from, 7)))).map((s) => ({
        id: s.id as string, userId: s.user_id as string, day: dayOf(s.start_at as Date), start: timeOf(s.start_at as Date), end: timeOf(s.end_at as Date),
      })),
    }));
  }

  /** Adds the shifts that do not run into one the agent already has; says how many were left out. */
  private async insert(tx: SqlRunner, actor: AuthUser, wanted: Span[]) {
    if (!wanted.length) return { added: 0, skipped: 0 };
    const first = Math.min(...wanted.map((w) => w.start.getTime()));
    const last = Math.max(...wanted.map((w) => w.end.getTime()));
    const busy: Span[] = (await tx.query(`SELECT user_id, start_at, end_at FROM shifts WHERE tenant_id = :tenantId AND start_at < :last AND end_at > :first`, { first: new Date(first), last: new Date(last) }))
      .map((r) => ({ userId: r.user_id as string, start: r.start_at as Date, end: r.end_at as Date }));
    let added = 0;
    for (const w of wanted) {
      if (busy.some((b) => b.userId === w.userId && b.start < w.end && w.start < b.end)) continue;
      await tx.execute(`INSERT INTO shifts (id, tenant_id, user_id, start_at, end_at, created_by) VALUES (:id, :tenantId, :u, :s, :e, :by)`,
        { id: newId(), u: w.userId, s: w.start, e: w.end, by: actor.userId });
      busy.push(w);
      added++;
    }
    return { added, skipped: wanted.length - added };
  }

  add(actor: AuthUser, dto: AddShiftsDto, ctx: RequestContext) {
    if (dto.start === dto.end) throw new BadRequestException('The shift needs an end time different from its start');
    const days = [...new Set(dto.days.map(checkDay))];
    const users = [...new Set(dto.userIds)];
    if (days.length * users.length > 500) throw new BadRequestException('Add at most 500 shifts at once');
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const known = new Set((await this.agents(tx)).map((a) => a.id));
      if (users.some((u) => !known.has(u))) throw new BadRequestException('Choose people who take calls');
      const wanted = users.flatMap((userId) => days.map((day) => ({ userId, start: at(day, dto.start), end: at(dto.end > dto.start ? day : addDays(day, 1), dto.end) })));
      const result = await this.insert(tx, actor, wanted);
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'shifts.added', entityType: 'shift', metadata: result }, ctx);
      return result;
    });
  }

  copyWeek(actor: AuthUser, dto: CopyWeekDto, ctx: RequestContext) {
    const from = checkDay(dto.from);
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const known = new Set((await this.agents(tx)).map((a) => a.id));
      const before = await this.shiftsBetween(tx, at(addDays(from, -7)), at(from));
      const result = await this.insert(tx, actor, before.filter((s) => known.has(s.user_id as string)).map((s) => ({
        userId: s.user_id as string, start: new Date((s.start_at as Date).getTime() + 7 * DAY), end: new Date((s.end_at as Date).getTime() + 7 * DAY),
      })));
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'shifts.copied', entityType: 'shift', metadata: { from, ...result } }, ctx);
      return result;
    });
  }

  remove(actor: AuthUser, id: string, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const done = await tx.execute(`DELETE FROM shifts WHERE tenant_id = :tenantId AND id = :id`, { id });
      if (!done.affectedRows) throw new NotFoundException('Shift not found');
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'shifts.removed', entityType: 'shift', entityId: id }, ctx);
    });
  }

  /** What each hour of a week is likely to bring, from the same weekday and hour in the weeks just gone. */
  forecast(actor: AuthUser, q: ForecastQuery): Promise<WorkforceForecast> {
    const from = checkDay(q.from);
    const weeks = Math.round(within(q.weeks, 4, 1, 12));
    const targetSeconds = within(q.targetSeconds, 20, 1, 3600);
    const targetPercent = within(q.targetPercent, 80, 1, 99);
    const shrinkagePercent = within(q.shrinkage, 30, 0, 80);
    return this.db.withTenant(actor.tenantId, async (tx) => {
      // whole days only: history ends at the start of today
      const end = at(dayOf(new Date()));
      const win = { from: new Date(end.getTime() - weeks * 7 * DAY), to: end };
      const slot = (col: string) => `WEEKDAY(DATE_ADD(${col}, INTERVAL ${TZ_MINUTES} MINUTE)) AS wd, HOUR(DATE_ADD(${col}, INTERVAL ${TZ_MINUTES} MINUTE)) AS hr`;
      const calls = await tx.query(
        `SELECT ${slot('started_at')}, SUM(direction = 'inbound') AS ib, SUM(direction = 'outbound') AS ob FROM call_sessions
          WHERE tenant_id = :tenantId AND started_at >= :from AND started_at < :to GROUP BY wd, hr`, win);
      const chats = await tx.query(
        `SELECT ${slot('created_at')}, COUNT(*) AS n FROM chat_sessions WHERE tenant_id = :tenantId AND created_at >= :from AND created_at < :to GROUP BY wd, hr`, win);
      const [talk] = await tx.query(
        `SELECT AVG(TIMESTAMPDIFF(SECOND, answered_at, ended_at)) AS s FROM call_sessions
          WHERE tenant_id = :tenantId AND answered_at IS NOT NULL AND ended_at IS NOT NULL AND started_at >= :from AND started_at < :to
            AND TIMESTAMPDIFF(SECOND, answered_at, ended_at) <= ${MAX_TALK_SECONDS}`, win);
      const [wrap] = await tx.query(
        `SELECT AVG(TIMESTAMPDIFF(SECOND, started_at, ended_at)) AS s FROM agent_state_log
          WHERE tenant_id = :tenantId AND state = 'after_call_work' AND ended_at IS NOT NULL AND started_at >= :from AND started_at < :to
            AND TIMESTAMPDIFF(SECOND, started_at, ended_at) <= ${MAX_WRAP_SECONDS}`, win);
      const [chat] = await tx.query(
        `SELECT AVG(TIMESTAMPDIFF(SECOND, assigned_at, closed_at)) AS s FROM chat_sessions
          WHERE tenant_id = :tenantId AND assigned_at IS NOT NULL AND closed_at IS NOT NULL AND created_at >= :from AND created_at < :to
            AND TIMESTAMPDIFF(SECOND, assigned_at, closed_at) <= ${MAX_TALK_SECONDS}`, win);
      const [cs] = await tx.query(`SELECT max_chats_per_agent AS n FROM chat_settings WHERE tenant_id = :tenantId`);

      const callSeconds = talk.s === null ? DEFAULT_CALL_SECONDS : Math.round(num(talk.s) + num(wrap.s));
      const chatSeconds = chat.s === null ? DEFAULT_CHAT_SECONDS : Math.round(num(chat.s));
      const rules = { callSeconds, chatSeconds, chatsPerAgent: num(cs?.n) || 3, targetSeconds, targetPercent, shrinkagePercent };
      const key = (wd: unknown, hr: unknown) => `${num(wd)}:${num(hr)}`;
      const callBy = new Map(calls.map((r) => [key(r.wd, r.hr), r]));
      const chatBy = new Map(chats.map((r) => [key(r.wd, r.hr), r]));
      // a shift that started the evening before still covers the first hours of the week
      const shifts = await this.shiftsBetween(tx, at(addDays(from, -1)), at(addDays(from, 7)));
      const round = (v: number) => Math.round(v * 10) / 10;

      const days = weekDays(from).map((date) => {
        const wd = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
        const hours = Array.from({ length: 24 }, (_, hour) => {
          const c = callBy.get(key(wd, hour));
          const load = { inbound: num(c?.ib) / weeks, outbound: num(c?.ob) / weeks, chats: num(chatBy.get(key(wd, hour))?.n) / weeks };
          // someone counts for an hour when they are there for at least half of it
          const middle = at(date).getTime() + (hour + 0.5) * 3_600_000;
          const planned = shifts.filter((s) => (s.start_at as Date).getTime() <= middle && (s.end_at as Date).getTime() > middle).length;
          return { hour, calls: round(load.inbound + load.outbound), chats: round(load.chats), required: agentsForHour(load, rules), planned };
        }).filter((h) => h.calls > 0 || h.chats > 0 || h.planned > 0);
        return { date, hours };
      });
      return { from, weeks, callSeconds, chatSeconds, days };
    });
  }

  /** Everyone with a shift now or later today, or earlier today, against what they are doing. */
  today(actor: AuthUser): Promise<WorkforceToday> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const now = new Date();
      const dayStart = at(dayOf(now));
      const shifts = await tx.query(
        `SELECT user_id, start_at, end_at FROM shifts WHERE tenant_id = :tenantId AND start_at < :tomorrow AND end_at > :dayStart ORDER BY start_at`,
        { dayStart, tomorrow: new Date(dayStart.getTime() + DAY) });
      const agents = await this.agents(tx);
      const states = new Map((await tx.query(`SELECT user_id, state FROM agent_states WHERE tenant_id = :tenantId`)).map((r) => [r.user_id as string, r.state as string]));
      // looking back a day covers shifts that began yesterday evening
      const log = await tx.query(
        `SELECT user_id, started_at, ended_at FROM agent_state_log WHERE tenant_id = :tenantId AND state <> 'logged_out' AND started_at >= :since ORDER BY started_at`,
        { since: new Date(dayStart.getTime() - DAY) });

      const names = new Map(agents.map((a) => [a.id, a]));
      const rows: WorkforceTodayRow[] = [];
      for (const s of shifts) {
        const a = names.get(s.user_id as string);
        if (!a) continue;
        const start = s.start_at as Date;
        const end = s.end_at as Date;
        const state = states.get(a.id) ?? 'logged_out';
        // the first time they were signed in during this shift
        const first = log.find((l) => l.user_id === a.id && (l.started_at as Date) < end && (l.ended_at === null || (l.ended_at as Date) > start));
        const came = first ? new Date(Math.max((first.started_at as Date).getTime(), start.getTime())) : null;
        const lateMinutes = came || start <= now ? Math.max(0, Math.floor(((came ?? new Date(Math.min(now.getTime(), end.getTime()))).getTime() - start.getTime()) / 60_000)) : 0;
        const status: WorkforceTodayRow['status'] = start > now ? 'later'
          : end <= now ? (came ? 'done' : 'absent')
          : state === 'break' ? 'break' : state === 'logged_out' || state === 'offline' ? (came ? 'away' : 'absent') : 'working';
        rows.push({ userId: a.id, name: a.name, team: a.team, start: timeOf(start), end: timeOf(end), state, status, lateMinutes });
      }
      // signed in now although no shift covers this moment
      const covered = new Set(shifts.filter((s) => (s.start_at as Date) <= now && (s.end_at as Date) > now).map((s) => s.user_id as string));
      const unplanned = agents.filter((a) => !covered.has(a.id) && !['logged_out', 'offline'].includes(states.get(a.id) ?? 'logged_out')).map((a) => ({ userId: a.id, name: a.name, state: states.get(a.id)! }));
      return { now: now.toISOString(), rows, unplanned };
    });
  }

  mine(actor: AuthUser): Promise<WorkforceMyShift[]> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const rows = await tx.query(
        `SELECT start_at, end_at FROM shifts WHERE tenant_id = :tenantId AND user_id = :u AND end_at > UTC_TIMESTAMP(3) AND start_at < DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 7 DAY) ORDER BY start_at LIMIT 14`,
        { u: actor.userId });
      return rows.map((r) => ({ day: dayOf(r.start_at as Date), start: timeOf(r.start_at as Date), end: timeOf(r.end_at as Date) }));
    });
  }

  async export(actor: AuthUser, q: ForecastQuery) {
    const [week, plan] = [await this.week(actor, q.from), await this.forecast(actor, q)];
    // a name that starts like a formula must stay text in the spreadsheet
    const safe = (v: string) => (/^[=+\-@]/.test(v) ? `'${v}` : v);
    const wb = new ExcelJS.Workbook();
    const roster = wb.addWorksheet('Roster');
    roster.addRow(['Agent', 'Team', ...week.days]).font = { bold: true };
    for (const a of week.agents) {
      roster.addRow([safe(a.name), safe(a.team ?? ''), ...week.days.map((d) => week.shifts.filter((s) => s.userId === a.id && s.day === d).map((s) => `${s.start}-${s.end}`).join(', '))]);
    }
    roster.columns.forEach((c) => { c.width = 18; });
    const sheet = wb.addWorksheet('Forecast');
    sheet.addRow(['Date', 'Hour', 'Calls expected', 'Chats expected', 'Agents needed', 'Agents planned', 'Difference']).font = { bold: true };
    for (const d of plan.days) for (const h of d.hours) sheet.addRow([d.date, `${String(h.hour).padStart(2, '0')}:00`, h.calls, h.chats, h.required, h.planned, h.planned - h.required]);
    sheet.columns.forEach((c) => { c.width = 16; });
    return { buffer: Buffer.from(await wb.xlsx.writeBuffer()), filename: `workforce_${week.from}.xlsx` };
  }
}

@ApiTags('workforce')
@ApiBearerAuth()
@Controller({ path: 'workforce', version: '1' })
export class WorkforceController {
  constructor(private readonly svc: WorkforceService) {}

  @Get('mine') @RequirePermissions('calls:make')
  mine(@CurrentUser() u: AuthUser) { return this.svc.mine(u); }

  @Get('week') @RequirePermissions('calls:monitor')
  week(@CurrentUser() u: AuthUser, @Query('from') from?: string) { return this.svc.week(u, from); }

  @Get('forecast') @RequirePermissions('calls:monitor')
  forecast(@CurrentUser() u: AuthUser, @Query() q: ForecastQuery) { return this.svc.forecast(u, q); }

  @Get('today') @RequirePermissions('calls:monitor')
  today(@CurrentUser() u: AuthUser) { return this.svc.today(u); }

  @Get('export') @RequirePermissions('calls:monitor', 'reports:export')
  async export(@CurrentUser() u: AuthUser, @Query() q: ForecastQuery, @Res({ passthrough: true }) res: Response) {
    const f = await this.svc.export(u, q);
    res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${f.filename}"`, 'Cache-Control': 'no-store' });
    return new StreamableFile(f.buffer);
  }

  @Post('shifts') @HttpCode(200) @RequirePermissions('calls:monitor')
  add(@CurrentUser() u: AuthUser, @Body() dto: AddShiftsDto, @ReqContext() ctx: RequestContext) { return this.svc.add(u, dto, ctx); }

  @Post('copy-week') @HttpCode(200) @RequirePermissions('calls:monitor')
  copy(@CurrentUser() u: AuthUser, @Body() dto: CopyWeekDto, @ReqContext() ctx: RequestContext) { return this.svc.copyWeek(u, dto, ctx); }

  @Delete('shifts/:id') @HttpCode(204) @RequirePermissions('calls:monitor')
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.remove(u, id, ctx); }
}
