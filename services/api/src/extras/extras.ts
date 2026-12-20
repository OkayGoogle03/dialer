import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsObject, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { Database, newId, SqlRunner } from '../database/database';
import { istDay } from '../leads/dialing-rules';
import { REPORTS } from '../reports/reports';

const num = (v: unknown) => Number(v ?? 0);
const clean = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------- customer rating of a call (C-SAT)

export class CsatDto {
  @ApiProperty() @IsInt() @Min(1) @Max(5) score: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) comment?: string;
}
export interface AlertItem { level: 'warning' | 'info'; text: string; link: string; noticeId?: string }
export interface CsatView { score: number; comment: string | null; recordedAt: string; recordedBy: string | null }

// ---------------------------------------------------------------- what calls cost and when to raise an alarm

export class CallRateDto {
  @ApiProperty({ description: 'paise per minute of an outgoing call' }) @IsInt() @Min(0) @Max(100000) paise: number;
}
export class AlarmLimitsDto {
  @ApiProperty() @IsInt() @Min(1) @Max(1440) acwMinutes: number;
  @ApiProperty({ description: '0 is off' }) @IsInt() @Min(0) @Max(10000) chatsWaiting: number;
  @ApiProperty({ description: 'percent of today\'s calls, 0 is off' }) @IsInt() @Min(0) @Max(100) answerRateMin: number;
  @ApiProperty({ description: '0 is off' }) @IsInt() @Min(0) @Max(10000) availableMin: number;
}
export interface ReportSettings extends AlarmLimitsDto { paise: number }

async function reportSettings(tx: SqlRunner): Promise<ReportSettings> {
  const [r] = await tx.query(`SELECT rate_paise, acw_minutes, chats_waiting, answer_rate_min, available_min FROM report_settings WHERE tenant_id = :tenantId`);
  return { paise: num(r?.rate_paise), acwMinutes: r ? num(r.acw_minutes) : 10, chatsWaiting: num(r?.chats_waiting), answerRateMin: num(r?.answer_rate_min), availableMin: num(r?.available_min) };
}

// ---------------------------------------------------------------- saved views and report designs

/** The filters a saved view may hold, by page. Anything else is refused, so a view cannot carry unexpected values. */
const VIEW_KEYS: Record<string, string[]> = { leads: ['q', 'status', 'campaignId', 'archived'] };

export class SavedViewDto {
  @ApiProperty() @IsString() @Length(1, 80) page: string;
  @ApiProperty() @IsString() @Length(1, 80) name: string;
  @ApiProperty() @IsObject() filters: Record<string, string>;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() shared?: boolean;
}
export interface SavedViewView { id: string; page: string; name: string; filters: Record<string, string>; shared: boolean; mine: boolean }

export class ReportDesignDto {
  @ApiProperty() @IsString() @Length(1, 80) name: string;
  @ApiProperty() @IsObject() design: Record<string, unknown>;
}
export interface ReportDesign { report: string; columns: string[]; days: number; campaignId?: string; userId?: string; teamId?: string; dispositionId?: string }
export interface SavedReportView { id: string; name: string; design: ReportDesign; mine: boolean }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A design the server will keep: a known report, a few plain column names, a period of 1 to 366 days, and ids that are ids. */
export function checkDesign(raw: Record<string, unknown>): ReportDesign {
  const report = String(raw.report ?? '');
  if (!REPORTS.some((r) => r.key === report)) throw new BadRequestException('Choose one of the reports');
  const columns = raw.columns;
  if (!Array.isArray(columns) || columns.length < 1 || columns.length > 40 || !columns.every((c) => typeof c === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(c))) throw new BadRequestException('Choose at least one column');
  const days = Number(raw.days);
  if (!Number.isInteger(days) || days < 1 || days > 366) throw new BadRequestException('The period must be 1 to 366 days');
  const out: ReportDesign = { report, columns: [...new Set(columns as string[])], days };
  for (const k of ['campaignId', 'userId', 'teamId', 'dispositionId'] as const) {
    const v = raw[k];
    if (v === undefined || v === null || v === '') continue;
    if (typeof v !== 'string' || !UUID.test(v)) throw new BadRequestException(`${k} is not valid`);
    out[k] = v;
  }
  return out;
}

@Injectable()
export class ExtrasService {
  constructor(private readonly db: Database, private readonly audit: AuditService) {}

  // ---------------------------------------------------------------- C-SAT

  /** A call is the agent's own, or a supervisor's (who may read every transcript) to look at. */
  private async callOf(tx: SqlRunner, actor: AuthUser, callId: string) {
    const [c] = await tx.query(`SELECT id, user_id, ended_at FROM call_sessions WHERE tenant_id = :tenantId AND id = :id`, { id: callId });
    if (!c || (c.user_id !== actor.userId && !actor.permissions.has('transcripts:read_all'))) throw new NotFoundException('Call not found');
    return c;
  }

  csatGet(actor: AuthUser, callId: string): Promise<CsatView | { score: null }> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      await this.callOf(tx, actor, callId);
      const [r] = await tx.query(`SELECT score, comment, created_at, recorded_by FROM call_csat WHERE tenant_id = :tenantId AND call_id = :id`, { id: callId });
      return r ? { score: num(r.score), comment: (r.comment as string) ?? null, recordedAt: (r.created_at as Date).toISOString(), recordedBy: (r.recorded_by as string) ?? null } : { score: null };
    });
  }

  csatPut(actor: AuthUser, callId: string, dto: CsatDto, ctx: RequestContext): Promise<CsatView> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const c = await this.callOf(tx, actor, callId);
      if (!c.ended_at) throw new BadRequestException('Rate the call after it has ended');
      await tx.execute(
        `INSERT INTO call_csat (tenant_id, call_id, score, comment, recorded_by) VALUES (:tenantId, :id, :s, :c, :u)
         ON DUPLICATE KEY UPDATE score = VALUES(score), comment = VALUES(comment), recorded_by = VALUES(recorded_by)`,
        { id: callId, s: dto.score, c: dto.comment ? clean(dto.comment).slice(0, 300) || null : null, u: actor.userId });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'call.csat_saved', entityType: 'call', entityId: callId, metadata: { score: dto.score } }, ctx);
      const [r] = await tx.query(`SELECT score, comment, created_at, recorded_by FROM call_csat WHERE tenant_id = :tenantId AND call_id = :id`, { id: callId });
      return { score: num(r.score), comment: (r.comment as string) ?? null, recordedAt: (r.created_at as Date).toISOString(), recordedBy: (r.recorded_by as string) ?? null };
    });
  }

  // ---------------------------------------------------------------- rate and alarm limits

  settings(actor: AuthUser): Promise<ReportSettings> {
    return this.db.withTenant(actor.tenantId, reportSettings);
  }

  saveSettings(actor: AuthUser, change: Partial<ReportSettings>, ctx: RequestContext): Promise<ReportSettings> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const s = { ...(await reportSettings(tx)), ...change };
      await tx.execute(
        `INSERT INTO report_settings (tenant_id, rate_paise, acw_minutes, chats_waiting, answer_rate_min, available_min, updated_by) VALUES (:tenantId, :p, :a, :c, :r, :v, :u)
         ON DUPLICATE KEY UPDATE rate_paise = VALUES(rate_paise), acw_minutes = VALUES(acw_minutes), chats_waiting = VALUES(chats_waiting), answer_rate_min = VALUES(answer_rate_min),
           available_min = VALUES(available_min), updated_by = VALUES(updated_by), updated_at = UTC_TIMESTAMP(3)`,
        { p: s.paise, a: s.acwMinutes, c: s.chatsWaiting, r: s.answerRateMin, v: s.availableMin, u: actor.userId });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'report.settings_saved', entityType: 'report_settings', entityId: actor.tenantId, metadata: { ...change } }, ctx);
      return s;
    });
  }

  // ---------------------------------------------------------------- what needs attention now

  /** Things a supervisor would want to know now, worked out from the live figures. Nothing is stored. */
  alerts(actor: AuthUser): Promise<AlertItem[]> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const out: AlertItem[] = [];
      const limits = await reportSettings(tx);
      const stuck = await tx.query(
        `SELECT u.display_name, TIMESTAMPDIFF(MINUTE, s.since, UTC_TIMESTAMP(3)) AS mins FROM agent_states s JOIN users u ON u.tenant_id = :tenantId AND u.id = s.user_id
          WHERE s.tenant_id = :tenantId AND s.state = 'after_call_work' AND s.since < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL :m MINUTE) ORDER BY s.since LIMIT 10`, { m: limits.acwMinutes });
      for (const r of stuck) out.push({ level: 'warning', text: `${r.display_name} has been in after-call work for ${num(r.mins)} minutes`, link: '/supervisor' });

      const [c] = await tx.query(
        `SELECT COUNT(*) AS total, COALESCE(SUM(status = 'failed'), 0) AS failed FROM call_sessions WHERE tenant_id = :tenantId AND direction = 'outbound' AND started_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 60 MINUTE)`);
      if (num(c.total) >= 5 && num(c.failed) / num(c.total) >= 0.5) out.push({ level: 'warning', text: `${num(c.failed)} of the last ${num(c.total)} calls placed in the past hour failed. Check the call server and the SIP accounts.`, link: '/call-servers' });

      if (limits.answerRateMin > 0) {
        // the day as India sees it; a handful of calls says nothing yet, so it starts at ten
        const from = new Date(Date.parse(`${istDay()}T00:00:00Z`) - 330 * 60_000);
        const [d] = await tx.query(`SELECT COUNT(*) AS total, COALESCE(SUM(answered_at IS NOT NULL), 0) AS answered FROM call_sessions WHERE tenant_id = :tenantId AND started_at >= :from`, { from });
        const rate = num(d.total) ? Math.round((num(d.answered) / num(d.total)) * 100) : 0;
        if (num(d.total) >= 10 && rate < limits.answerRateMin) out.push({ level: 'warning', text: `Today's answer rate is ${rate}%, below your limit of ${limits.answerRateMin}%`, link: '/supervisor' });
      }
      if (limits.availableMin > 0) {
        // quiet when nobody is signed in at all, so a closed office raises nothing
        const [a] = await tx.query(`SELECT COUNT(*) AS signed_in, COALESCE(SUM(state = 'available'), 0) AS free FROM agent_states WHERE tenant_id = :tenantId AND state <> 'logged_out'`);
        if (num(a.signed_in) > 0 && num(a.free) < limits.availableMin) out.push({ level: 'warning', text: `Agents available now: ${num(a.free)}, below your limit of ${limits.availableMin}`, link: '/supervisor' });
      }
      if (limits.chatsWaiting > 0) {
        const [q] = await tx.query(`SELECT COUNT(*) AS n FROM chat_sessions WHERE tenant_id = :tenantId AND status = 'waiting'`);
        if (num(q.n) > limits.chatsWaiting) out.push({ level: 'warning', text: `Chats waiting: ${num(q.n)}, above your limit of ${limits.chatsWaiting}`, link: '/chats' });
      }

      const [chat] = await tx.query(`SELECT enabled, first_reply_seconds FROM chat_settings WHERE tenant_id = :tenantId`);
      if (chat?.enabled) {
        const [w] = await tx.query(
          `SELECT COUNT(*) AS n, COALESCE(SUM(created_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL :s SECOND)), 0) AS late FROM chat_sessions WHERE tenant_id = :tenantId AND status = 'waiting'`, { s: num(chat.first_reply_seconds) });
        const [on] = await tx.query(`SELECT COUNT(*) AS n FROM chat_agents WHERE tenant_id = :tenantId AND last_seen_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 20 SECOND)`);
        if (num(w.late) > 0) out.push({ level: 'warning', text: `${num(w.late)} chat${num(w.late) === 1 ? ' has' : 's have'} waited longer than the first-reply target`, link: '/chats' });
        if (num(w.n) > 0 && num(on.n) === 0) out.push({ level: 'warning', text: 'Chats are waiting and no agent has the chat inbox open', link: '/chats' });
      }

      const [cb] = await tx.query(`SELECT COUNT(*) AS n FROM callbacks WHERE tenant_id = :tenantId AND status = 'pending' AND scheduled_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 15 MINUTE)`);
      if (num(cb.n) > 0) out.push({ level: 'info', text: `${num(cb.n)} callback${num(cb.n) === 1 ? ' is' : 's are'} more than 15 minutes overdue`, link: '/callbacks' });
      const notices = await tx.query(
        `SELECT n.id, n.rule_name, n.message, l.name AS lead_name FROM workflow_notices n LEFT JOIN leads l ON l.tenant_id = :tenantId AND l.id = n.lead_id
          WHERE n.tenant_id = :tenantId AND n.resolved_at IS NULL ORDER BY n.created_at DESC LIMIT 10`);
      for (const n of notices) out.push({ level: 'warning', text: `${n.message} (lead ${n.lead_name ?? 'removed'}, rule "${n.rule_name}")`, link: '/leads', noticeId: n.id as string });
      return out;
    });
  }

  resolveNotice(actor: AuthUser, id: string) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const r = await tx.execute(`UPDATE workflow_notices SET resolved_at = UTC_TIMESTAMP(3), resolved_by = :u WHERE tenant_id = :tenantId AND id = :id AND resolved_at IS NULL`, { id, u: actor.userId });
      if (!r.affectedRows) throw new NotFoundException('Notice not found');
    });
  }

  // ---------------------------------------------------------------- saved lead selections

  listViews(actor: AuthUser, page: string): Promise<SavedViewView[]> {
    if (!VIEW_KEYS[page]) throw new BadRequestException('Unknown page');
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const rows = await tx.query(`SELECT id, name, filters, shared, user_id FROM saved_views WHERE tenant_id = :tenantId AND page = :p AND (user_id = :u OR shared = 1) ORDER BY name`, { p: page, u: actor.userId });
      return rows.map((r) => ({ id: r.id as string, page, name: r.name as string, filters: JSON.parse(r.filters as string) as Record<string, string>, shared: !!r.shared, mine: r.user_id === actor.userId }));
    });
  }

  saveView(actor: AuthUser, dto: SavedViewDto, ctx: RequestContext): Promise<SavedViewView> {
    const keys = VIEW_KEYS[dto.page];
    if (!keys) throw new BadRequestException('Unknown page');
    const name = clean(dto.name);
    if (!name) throw new BadRequestException('Give the selection a name');
    const filters: Record<string, string> = {};
    for (const [k, v] of Object.entries(dto.filters)) {
      if (!keys.includes(k) || typeof v !== 'string' || v.length > 200) throw new BadRequestException(`"${k}" is not a filter of this page`);
      if (v) filters[k] = v;
    }
    if (dto.shared && !actor.permissions.has('tenant:manage')) throw new BadRequestException('Only an administrator can share a selection with everyone');
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [n] = await tx.query(`SELECT COUNT(*) AS n FROM saved_views WHERE tenant_id = :tenantId AND page = :p AND user_id = :u`, { p: dto.page, u: actor.userId });
      if (num(n.n) >= 30) throw new BadRequestException('You can keep 30 selections. Remove one first.');
      const id = newId();
      await tx.execute(`INSERT INTO saved_views (id, tenant_id, user_id, page, name, filters, shared) VALUES (:id, :tenantId, :u, :p, :n, :f, :s)`,
        { id, u: actor.userId, p: dto.page, n: name.slice(0, 80), f: JSON.stringify(filters), s: dto.shared ? 1 : 0 });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'view.saved', entityType: 'saved_view', entityId: id, metadata: { page: dto.page, shared: !!dto.shared } }, ctx);
      return { id, page: dto.page, name: name.slice(0, 80), filters, shared: !!dto.shared, mine: true };
    });
  }

  deleteView(actor: AuthUser, id: string, ctx: RequestContext): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [v] = await tx.query(`SELECT user_id FROM saved_views WHERE tenant_id = :tenantId AND id = :id`, { id });
      if (!v || (v.user_id !== actor.userId && !actor.permissions.has('tenant:manage'))) throw new NotFoundException('Selection not found');
      await tx.execute(`DELETE FROM saved_views WHERE tenant_id = :tenantId AND id = :id`, { id });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'view.deleted', entityType: 'saved_view', entityId: id }, ctx);
    });
  }

  // ---------------------------------------------------------------- saved report designs

  listDesigns(actor: AuthUser): Promise<SavedReportView[]> {
    return this.db.withTenant(actor.tenantId, async (tx) => (await tx.query(`SELECT id, name, design, created_by FROM saved_reports WHERE tenant_id = :tenantId ORDER BY name`))
      .map((r) => ({ id: r.id as string, name: r.name as string, design: JSON.parse(r.design as string) as ReportDesign, mine: r.created_by === actor.userId })));
  }

  saveDesign(actor: AuthUser, dto: ReportDesignDto, ctx: RequestContext): Promise<SavedReportView> {
    const design = checkDesign(dto.design);
    const name = clean(dto.name);
    if (!name) throw new BadRequestException('Give the report a name');
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [n] = await tx.query(`SELECT COUNT(*) AS n FROM saved_reports WHERE tenant_id = :tenantId`);
      if (num(n.n) >= 100) throw new BadRequestException('Your company can keep 100 designed reports. Remove one first.');
      const id = newId();
      await tx.execute(`INSERT INTO saved_reports (id, tenant_id, created_by, name, design) VALUES (:id, :tenantId, :u, :n, :d)`, { id, u: actor.userId, n: name.slice(0, 80), d: JSON.stringify(design) });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'report.designed', entityType: 'saved_report', entityId: id, metadata: { report: design.report } }, ctx);
      return { id, name: name.slice(0, 80), design, mine: true };
    });
  }

  deleteDesign(actor: AuthUser, id: string, ctx: RequestContext): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [v] = await tx.query(`SELECT created_by FROM saved_reports WHERE tenant_id = :tenantId AND id = :id`, { id });
      if (!v || (v.created_by !== actor.userId && !actor.permissions.has('tenant:manage'))) throw new NotFoundException('Report not found');
      await tx.execute(`DELETE FROM saved_reports WHERE tenant_id = :tenantId AND id = :id`, { id });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'report.design_deleted', entityType: 'saved_report', entityId: id }, ctx);
    });
  }
}

@ApiTags('extras')
@ApiBearerAuth()
@Controller({ version: '1' })
export class ExtrasController {
  constructor(private readonly svc: ExtrasService) {}

  @Get('call-history/:id/csat') @RequirePermissions('calls:make')
  csat(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.csatGet(u, id); }

  @Put('call-history/:id/csat') @RequirePermissions('calls:make')
  saveCsat(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CsatDto, @ReqContext() ctx: RequestContext) { return this.svc.csatPut(u, id, dto, ctx); }

  @Get('report-settings') @RequirePermissions('reports:read')
  settings(@CurrentUser() u: AuthUser) { return this.svc.settings(u); }

  @Put('report-settings/call-rate') @RequirePermissions('tenant:manage')
  saveRate(@CurrentUser() u: AuthUser, @Body() dto: CallRateDto, @ReqContext() ctx: RequestContext) { return this.svc.saveSettings(u, { paise: dto.paise }, ctx); }

  @Put('report-settings/alarms') @RequirePermissions('calls:monitor')
  saveAlarms(@CurrentUser() u: AuthUser, @Body() dto: AlarmLimitsDto, @ReqContext() ctx: RequestContext) { return this.svc.saveSettings(u, { ...dto }, ctx); }

  @Get('alerts') @RequirePermissions('calls:monitor')
  alerts(@CurrentUser() u: AuthUser) { return this.svc.alerts(u); }

  @Post('alerts/notices/:id/resolve') @HttpCode(204) @RequirePermissions('calls:monitor')
  resolveNotice(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.resolveNotice(u, id); }

  @Get('saved-views') @RequirePermissions('contacts:read')
  views(@CurrentUser() u: AuthUser, @Query('page') page = 'leads') { return this.svc.listViews(u, page); }

  @Post('saved-views') @RequirePermissions('contacts:read')
  saveView(@CurrentUser() u: AuthUser, @Body() dto: SavedViewDto, @ReqContext() ctx: RequestContext) { return this.svc.saveView(u, dto, ctx); }

  @Delete('saved-views/:id') @HttpCode(204) @RequirePermissions('contacts:read')
  deleteView(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.deleteView(u, id, ctx); }

  @Get('report-designs') @RequirePermissions('reports:read')
  designs(@CurrentUser() u: AuthUser) { return this.svc.listDesigns(u); }

  @Post('report-designs') @RequirePermissions('reports:read')
  saveDesign(@CurrentUser() u: AuthUser, @Body() dto: ReportDesignDto, @ReqContext() ctx: RequestContext) { return this.svc.saveDesign(u, dto, ctx); }

  @Delete('report-designs/:id') @HttpCode(204) @RequirePermissions('reports:read')
  deleteDesign(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.deleteDesign(u, id, ctx); }
}
