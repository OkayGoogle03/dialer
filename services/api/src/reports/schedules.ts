import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Headers, HttpCode, Inject, Injectable, NotFoundException, OnModuleDestroy, OnModuleInit, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { createHash, timingSafeEqual } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { MailService } from '../auth/mail.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, Public, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { APP_CONFIG, AppConfig } from '../config/env';
import { Database, newId, PlatformDatabase, Row, SqlRunner } from '../database/database';
import { ReportFilters, ReportsService } from './reports';

export const FREQUENCIES = ['daily', 'weekly', 'monthly'] as const;
export type Frequency = (typeof FREQUENCIES)[number];
const MAX_SCHEDULES = 20;
/** India Standard Time, like the report days. Reports go out at 07:00 there, which is 01:30 UTC. */
const TZ_MS = 330 * 60_000;
const SEND_AT_MS = 7 * 3_600_000;
const DAY = 86_400_000;

/** The next 07:00 (India) after `now`: every day, every Monday, or the 1st of every month. */
export function nextRun(frequency: Frequency, now: Date): Date {
  const local = now.getTime() + TZ_MS;
  for (let day = Math.floor(local / DAY) * DAY; ; day += DAY) {
    if (day + SEND_AT_MS <= local) continue;
    const d = new Date(day);
    if (frequency === 'weekly' && d.getUTCDay() !== 1) continue;
    if (frequency === 'monthly' && d.getUTCDate() !== 1) continue;
    return new Date(day + SEND_AT_MS - TZ_MS);
  }
}

/** The days a report covers when it goes out: yesterday, the last 7 days, or the month that has just ended. */
export function period(frequency: Frequency, now: Date): { from: string; to: string } {
  const today = new Date(now.getTime() + TZ_MS);
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const midnight = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  if (frequency === 'daily') return { from: iso(midnight - DAY), to: iso(midnight - DAY) };
  if (frequency === 'weekly') return { from: iso(midnight - 7 * DAY), to: iso(midnight - DAY) };
  const end = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1) - DAY;
  const e = new Date(end);
  return { from: iso(Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), 1)), to: iso(end) };
}

export class ScheduleDto {
  @ApiProperty() @IsString() @Length(1, 80) name: string;
  @ApiProperty() @IsString() @Length(1, 40) reportKey: string;
  @ApiProperty({ enum: ['csv', 'xlsx'] }) @IsIn(['csv', 'xlsx']) format: 'csv' | 'xlsx';
  @ApiProperty({ enum: FREQUENCIES }) @IsIn([...FREQUENCIES]) frequency: Frequency;
  @ApiProperty({ description: 'users of this company who may export reports' }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @IsUUID('all', { each: true }) recipients: string[];
  @ApiPropertyOptional() @IsOptional() @IsUUID() campaignId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() userId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() teamId?: string;
}
export class ScheduleActiveDto { @ApiProperty() @IsBoolean() active: boolean }

const json = <T,>(v: unknown, empty: T): T => { try { return JSON.parse(String(v)) as T; } catch { return empty; } };
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : null);
const view = (r: Row) => ({
  id: r.id as string, name: r.name as string, reportKey: r.report_key as string, format: r.format as string, frequency: r.frequency as Frequency,
  recipients: json<string[]>(r.recipients, []), filters: json<Record<string, string>>(r.filters, {}), active: !!r.active,
  nextRunAt: iso(r.next_run_at), lastRunAt: iso(r.last_run_at), lastResult: (r.last_result as string | null) ?? null, createdByName: (r.created_by_name as string | null) ?? null,
});

/** The users of this company who are active now and may export reports: the only people a report can be sent to, or run as. */
async function exporters(tx: SqlRunner): Promise<{ id: string; name: string; email: string }[]> {
  const rows = await tx.query(
    `SELECT DISTINCT u.id, u.display_name, u.email FROM users u
       JOIN user_roles ur ON ur.tenant_id = :tenantId AND ur.user_id = u.id
       JOIN role_permissions rp ON rp.tenant_id = :tenantId AND rp.role_id = ur.role_id AND rp.permission_key = 'reports:export'
      WHERE u.tenant_id = :tenantId AND u.record_status = 1 AND u.deleted_at IS NULL AND u.status = 'active' ORDER BY u.display_name`);
  return rows.map((r) => ({ id: r.id as string, name: r.display_name as string, email: r.email as string }));
}

@Injectable()
export class ReportSchedulesService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly db: Database, private readonly platformDb: PlatformDatabase, private readonly reports: ReportsService,
    private readonly mail: MailService, private readonly audit: AuditService, @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** A server that stays running sends on its own; a serverless host has no timers and calls POST /jobs/run instead. */
  onModuleInit() {
    if (process.env.VERCEL || this.config.nodeEnv === 'test' || !this.mail.enabled) return;
    this.timer = setInterval(() => void this.runDue().catch(() => undefined), 5 * 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** People who see everything of the company see every schedule; others their own. */
  private mine(actor: AuthUser) {
    return actor.permissions.has('tenant:manage') ? { sql: '', p: {} } : { sql: ' AND s.created_by = :me', p: { me: actor.userId } };
  }

  list(actor: AuthUser) {
    const m = this.mine(actor);
    return this.db.withTenant(actor.tenantId, async (tx) => ({
      mailReady: this.mail.enabled,
      people: (await exporters(tx)).map(({ id, name }) => ({ id, name })),
      items: (await tx.query(
        `SELECT s.*, u.display_name AS created_by_name FROM report_schedules s LEFT JOIN users u ON u.tenant_id = :tenantId AND u.id = s.created_by
          WHERE s.tenant_id = :tenantId${m.sql} ORDER BY s.name`, m.p)).map(view),
    }));
  }

  create(actor: AuthUser, dto: ScheduleDto, ctx: RequestContext) {
    if (!this.reports.catalog().some((r) => r.key === dto.reportKey)) throw new NotFoundException('Unknown report');
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Give the schedule a name');
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const allowed = new Set((await exporters(tx)).map((u) => u.id));
      const recipients = [...new Set(dto.recipients)];
      if (recipients.some((r) => !allowed.has(r))) throw new BadRequestException('Reports can only be sent to active users who may export reports');
      const [{ n }] = await tx.query(`SELECT COUNT(*) AS n FROM report_schedules WHERE tenant_id = :tenantId`);
      if (Number(n) >= MAX_SCHEDULES) throw new BadRequestException(`A company can have at most ${MAX_SCHEDULES} schedules`);
      const id = newId();
      const filters = Object.fromEntries((['campaignId', 'userId', 'teamId'] as const).filter((k) => dto[k]).map((k) => [k, dto[k]]));
      await tx.execute(
        `INSERT INTO report_schedules (id, tenant_id, created_by, name, report_key, filters, format, frequency, recipients, next_run_at)
         VALUES (:id, :tenantId, :u, :n, :k, :f, :fmt, :q, :r, :next)`,
        { id, u: actor.userId, n: name, k: dto.reportKey, f: JSON.stringify(filters), fmt: dto.format, q: dto.frequency, r: JSON.stringify(recipients), next: nextRun(dto.frequency, new Date()) });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'report.schedule_created', entityType: 'report_schedule', entityId: id, metadata: { report: dto.reportKey, recipients: recipients.length } }, ctx);
      const [row] = await tx.query(`SELECT * FROM report_schedules WHERE tenant_id = :tenantId AND id = :id`, { id });
      return view(row);
    });
  }

  setActive(actor: AuthUser, id: string, active: boolean) {
    const m = this.mine(actor);
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [row] = await tx.query(`SELECT s.frequency FROM report_schedules s WHERE s.tenant_id = :tenantId AND s.id = :id${m.sql}`, { id, ...m.p });
      if (!row) throw new NotFoundException('Schedule not found');
      // switching on again counts from now, so nothing missed while it was off is sent late
      await tx.execute(`UPDATE report_schedules SET active = :a, next_run_at = :next WHERE tenant_id = :tenantId AND id = :id`, { id, a: active ? 1 : 0, next: nextRun(row.frequency as Frequency, new Date()) });
      return { id, active };
    });
  }

  remove(actor: AuthUser, id: string, ctx: RequestContext) {
    const m = this.mine(actor);
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [row] = await tx.query(`SELECT s.id FROM report_schedules s WHERE s.tenant_id = :tenantId AND s.id = :id${m.sql}`, { id, ...m.p });
      if (!row) throw new NotFoundException('Schedule not found');
      await tx.execute(`DELETE FROM report_schedules WHERE tenant_id = :tenantId AND id = :id`, { id });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'report.schedule_deleted', entityType: 'report_schedule', entityId: id }, ctx);
    });
  }

  /** Sends every report that is due. Safe to call often and from two places at once: a run is claimed before it is sent. */
  async runDue(now = new Date()): Promise<{ sent: number; failed: number }> {
    const result = { sent: 0, failed: 0 };
    if (!this.mail.enabled) return result;
    const due = await this.platformDb.withPlatform((tx) => tx.query(
      `SELECT s.id, s.tenant_id FROM report_schedules s JOIN tenants t ON t.id = s.tenant_id AND t.status = 'active' AND t.deleted_at IS NULL
        WHERE s.active = 1 AND s.next_run_at <= :now ORDER BY s.next_run_at LIMIT 20`, { now }));
    for (const d of due) {
      const ok = await this.runOne(d.tenant_id as string, d.id as string, now);
      if (ok !== null) result[ok ? 'sent' : 'failed'] += 1;
    }
    return result;
  }

  /** True when sent, false when it failed, null when someone else took it. A failed run waits for the next one. */
  private async runOne(tenantId: string, id: string, now: Date): Promise<boolean | null> {
    const claimed = await this.db.withTenant(tenantId, async (tx) => {
      const [row] = await tx.query(`SELECT * FROM report_schedules WHERE tenant_id = :tenantId AND id = :id AND active = 1 AND next_run_at <= :now FOR UPDATE`, { id, now });
      if (!row) return null;
      await tx.execute(`UPDATE report_schedules SET next_run_at = :next, last_run_at = :now WHERE tenant_id = :tenantId AND id = :id`, { id, now, next: nextRun(row.frequency as Frequency, now) });
      return { schedule: view(row), createdBy: row.created_by as string, people: await exporters(tx) };
    });
    if (!claimed) return null;
    const { schedule, createdBy, people } = claimed;
    let outcome: string;
    let ok = false;
    try {
      // the report is made with the rights of whoever scheduled it, so it stops when they lose the right to export
      if (!people.some((p) => p.id === createdBy)) throw new Error('the person who made this schedule may no longer export reports');
      const to = people.filter((p) => schedule.recipients.includes(p.id));
      if (!to.length) throw new Error('none of the people it was to go to may receive it now');
      const actor = { userId: createdBy, tenantId, permissions: new Set(['reports:read', 'reports:export']), roles: [], isPlatformAdmin: false } as unknown as AuthUser;
      const filters: ReportFilters = { ...schedule.filters, ...period(schedule.frequency, now) };
      const file = schedule.format === 'xlsx' ? await this.reports.xlsx(actor, schedule.reportKey, filters) : await this.reports.csv(actor, schedule.reportKey, filters);
      const text = `Your scheduled report "${schedule.name}" for ${filters.from} to ${filters.to} is attached.\n\nTo change or stop it, open Reports in the Dialer.`;
      for (const p of to) await this.mail.send(p.email, `Report: ${schedule.name} (${filters.from} to ${filters.to})`, text, [{ filename: file.filename, content: file.buffer, contentType: file.type }]);
      ok = true;
      outcome = `Sent to ${to.length}`;
    } catch (e) {
      // a mail server's answer can quote addresses, so only our own wording or the error's code is kept
      const code = (e as { code?: string }).code;
      outcome = `Not sent: ${code ? `the mail server could not be used (${code})` : (e as Error).message}`.slice(0, 200);
    }
    await this.db.withTenant(tenantId, (tx) => tx.execute(`UPDATE report_schedules SET last_result = :r WHERE tenant_id = :tenantId AND id = :id`, { id, r: outcome }));
    return ok;
  }
}

@ApiTags('reports')
@ApiBearerAuth()
@Controller({ path: 'report-schedules', version: '1' })
export class ReportSchedulesController {
  constructor(private readonly svc: ReportSchedulesService) {}

  @Get() @RequirePermissions('reports:export')
  list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }

  @Post() @RequirePermissions('reports:export')
  create(@CurrentUser() u: AuthUser, @Body() dto: ScheduleDto, @ReqContext() ctx: RequestContext) { return this.svc.create(u, dto, ctx); }

  @Put(':id/active') @RequirePermissions('reports:export')
  setActive(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ScheduleActiveDto) { return this.svc.setActive(u, id, dto.active); }

  @Delete(':id') @HttpCode(204) @RequirePermissions('reports:export')
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.remove(u, id, ctx); }
}

const digest = (s: string) => createHash('sha256').update(s).digest();

/** Called by a scheduler outside the app. Off until CRON_SECRET is set; the caller shows it as a bearer token. */
@Controller({ path: 'jobs', version: '1' })
export class JobsController {
  constructor(private readonly svc: ReportSchedulesService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  private check(header: string | undefined) {
    const secret = this.config.cronSecret;
    if (!secret) throw new NotFoundException('Not set up');
    if (!timingSafeEqual(digest(header ?? ''), digest(`Bearer ${secret}`))) throw new ForbiddenException('Not allowed');
  }

  // GET as well, because that is what Vercel's scheduler sends
  @Public() @Get('run')
  get(@Headers('authorization') auth?: string) { this.check(auth); return this.svc.runDue(); }

  @Public() @Post('run') @HttpCode(200)
  post(@Headers('authorization') auth?: string) { this.check(auth); return this.svc.runDue(); }
}
