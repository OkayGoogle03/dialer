import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { CAMPAIGN_TYPES, type CampaignDetail, type CampaignQueue, type CampaignStatus, type CampaignType, type CampaignView } from '@dialer/shared-types';
import { ArrayMaxSize, IsArray, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { Database, newId, Row, SqlRunner } from '../database/database';
import { istDay, OPEN_SQL, RULES_ALLOW, RULES_EXHAUSTED } from './dialing-rules';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const WHEN_EXHAUSTED = ['expired', 'failed'] as const;

export class CreateCampaignDto {
  @ApiProperty() @IsString() @Length(1, 150) name: string;
  @ApiPropertyOptional({ enum: CAMPAIGN_TYPES }) @IsOptional() @IsIn([...CAMPAIGN_TYPES]) type?: CampaignType;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20000) script?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() startsAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() endsAt?: string;
  @ApiPropertyOptional({ example: '09:00' }) @IsOptional() @Matches(HHMM, { message: 'windowStart must be HH:MM' }) windowStart?: string;
  @ApiPropertyOptional({ example: '18:00' }) @IsOptional() @Matches(HHMM, { message: 'windowEnd must be HH:MM' }) windowEnd?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(100) maxAttempts?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(20) maxAttemptsPerDay?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(365) maxDaysAfterFirst?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(10080) minGapMinutes?: number;
  @ApiPropertyOptional({ enum: WHEN_EXHAUSTED }) @IsOptional() @IsIn([...WHEN_EXHAUSTED]) whenExhausted?: 'expired' | 'failed';
  @ApiPropertyOptional() @IsOptional() @IsUUID() skillId?: string;
}

export class UpdateCampaignDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 150) name?: string;
  @ApiPropertyOptional({ enum: CAMPAIGN_TYPES }) @IsOptional() @IsIn([...CAMPAIGN_TYPES]) type?: CampaignType;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(500) description?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(20000) script?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsDateString() startsAt?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsDateString() endsAt?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(HHMM) windowStart?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(HHMM) windowEnd?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) @Max(100) maxAttempts?: number | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) @Max(20) maxAttemptsPerDay?: number | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) @Max(365) maxDaysAfterFirst?: number | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) @Max(10080) minGapMinutes?: number | null;
  @ApiPropertyOptional({ enum: WHEN_EXHAUSTED }) @IsOptional() @IsIn([...WHEN_EXHAUSTED]) whenExhausted?: 'expired' | 'failed';
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() skillId?: string | null;
}

export class IdsDto {
  @ApiProperty({ isArray: true, type: String }) @IsArray() @ArrayMaxSize(1000) @IsUUID('all', { each: true }) ids: string[];
}

/** Which status a campaign may move to from each status. A stopped campaign is finished. */
const NEXT: Record<CampaignStatus, CampaignStatus[]> = { draft: ['active', 'stopped'], active: ['paused', 'stopped'], paused: ['active', 'stopped'], stopped: [] };
export const canMoveTo = (from: CampaignStatus, to: CampaignStatus) => NEXT[from].includes(to);

const VIEW_SQL = `
  SELECT c.*,
    (SELECT COUNT(*) FROM leads l WHERE l.tenant_id = :tenantId AND l.campaign_id = c.id AND l.record_status = 1) AS lead_count,
    (SELECT COUNT(*) FROM campaign_agents a WHERE a.tenant_id = :tenantId AND a.campaign_id = c.id) AS agent_count,
    (SELECT COUNT(*) FROM campaign_teams t WHERE t.tenant_id = :tenantId AND t.campaign_id = c.id) AS team_count,
    (SELECT s.name FROM skills s WHERE s.tenant_id = :tenantId AND s.id = c.skill_id AND s.record_status = 1) AS skill_name
  FROM campaigns c WHERE c.tenant_id = :tenantId AND c.record_status = 1`;

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const toView = (r: Row): CampaignView => ({
  id: r.id, name: r.name, type: r.type, status: r.status, description: r.description, script: r.script, startsAt: iso(r.starts_at), endsAt: iso(r.ends_at),
  windowStart: r.window_start, windowEnd: r.window_end,
  maxAttempts: num(r.max_attempts), maxAttemptsPerDay: num(r.max_attempts_per_day), maxDaysAfterFirst: num(r.max_days_after_first), minGapMinutes: num(r.min_gap_minutes),
  whenExhausted: r.when_exhausted === 'failed' ? 'failed' : 'expired', skillId: r.skill_id ?? null, skillName: r.skill_name ?? null, leadCount: Number(r.lead_count), agentCount: Number(r.agent_count), teamCount: Number(r.team_count), createdAt: r.created_at.toISOString(),
});
const toDate = (s: string | null | undefined) => (s ? new Date(s) : null);

@Injectable()
export class CampaignsService {
  constructor(private readonly db: Database, private readonly audit: AuditService) {}

  list(actor: AuthUser) {
    return this.db.withTenant(actor.tenantId, async (tx) => (await tx.query(`${VIEW_SQL} ORDER BY c.created_at DESC`)).map(toView));
  }

  get(actor: AuthUser, id: string) {
    return this.db.withTenant(actor.tenantId, (tx) => this.detail(tx, id));
  }

  create(actor: AuthUser, dto: CreateCampaignDto, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      this.checkDates(dto.startsAt, dto.endsAt, dto.windowStart, dto.windowEnd);
      const id = newId();
      try {
        await tx.execute(
          `INSERT INTO campaigns (id, tenant_id, name, type, description, script, starts_at, ends_at, window_start, window_end, created_by)
           VALUES (:id, :tenantId, :n, :t, :d, :s, :sa, :ea, :ws, :we, :u)`,
          { id, n: dto.name.trim(), t: dto.type ?? 'manual', d: dto.description?.trim() || null, s: dto.script ?? null, sa: toDate(dto.startsAt), ea: toDate(dto.endsAt), ws: dto.windowStart ?? null, we: dto.windowEnd ?? null, u: actor.userId });
      } catch (e) { throw this.duplicate(e); }
      await this.setRules(tx, id, dto);
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'campaign.created', entityType: 'campaign', entityId: id, metadata: { name: dto.name, type: dto.type ?? 'manual' } }, ctx);
      return this.detail(tx, id);
    });
  }

  update(actor: AuthUser, id: string, dto: UpdateCampaignDto, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const now = await this.detail(tx, id);
      if (now.status === 'stopped') throw new BadRequestException('A stopped campaign cannot be changed');
      this.checkDates(dto.startsAt === undefined ? now.startsAt : dto.startsAt, dto.endsAt === undefined ? now.endsAt : dto.endsAt,
        dto.windowStart === undefined ? now.windowStart : dto.windowStart, dto.windowEnd === undefined ? now.windowEnd : dto.windowEnd);
      const sets: string[] = [];
      const p: Record<string, unknown> = { id };
      const put = (col: string, key: string, v: unknown) => { sets.push(`${col} = :${key}`); p[key] = v; };
      if (dto.name !== undefined) put('name', 'n', dto.name.trim());
      if (dto.type !== undefined) put('type', 't', dto.type);
      if (dto.description !== undefined) put('description', 'd', dto.description?.trim() || null);
      if (dto.script !== undefined) put('script', 's', dto.script);
      if (dto.startsAt !== undefined) put('starts_at', 'sa', toDate(dto.startsAt));
      if (dto.endsAt !== undefined) put('ends_at', 'ea', toDate(dto.endsAt));
      if (dto.windowStart !== undefined) put('window_start', 'ws', dto.windowStart);
      if (dto.windowEnd !== undefined) put('window_end', 'we', dto.windowEnd);
      try { if (sets.length) await tx.execute(`UPDATE campaigns SET ${sets.join(', ')} WHERE tenant_id = :tenantId AND id = :id`, p); } catch (e) { throw this.duplicate(e); }
      await this.setRules(tx, id, dto);
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'campaign.updated', entityType: 'campaign', entityId: id, metadata: { fields: Object.keys(dto) } }, ctx);
      return this.detail(tx, id);
    });
  }

  /** draft → active, active ⇄ paused, active/paused → stopped. */
  setStatus(actor: AuthUser, id: string, to: CampaignStatus, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const c = await this.detail(tx, id);
      if (!canMoveTo(c.status, to)) throw new BadRequestException(`A ${c.status} campaign cannot become ${to}`);
      if (to === 'active') {
        if (c.endsAt && new Date(c.endsAt) < new Date()) throw new BadRequestException('The campaign end date has passed. Change it before starting.');
        if (c.type !== 'inbound' && c.agentCount === 0 && c.teamCount === 0) throw new BadRequestException('Assign at least one agent or team before starting the campaign');
      }
      await tx.execute(`UPDATE campaigns SET status = :s WHERE tenant_id = :tenantId AND id = :id`, { id, s: to });
      await this.audit.log(tx, { actorUserId: actor.userId, action: `campaign.${to}`, entityType: 'campaign', entityId: id, metadata: { from: c.status } }, ctx);
      return this.detail(tx, id);
    });
  }

  /** How the campaign's leads stand: by status, how many can be called now, and what is held back. */
  queue(actor: AuthUser, id: string): Promise<CampaignQueue> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      await this.detail(tx, id);
      const by = await tx.query(`SELECT status, COUNT(*) AS n FROM leads WHERE tenant_id = :tenantId AND record_status = 1 AND archived_at IS NULL AND campaign_id = :id GROUP BY status`, { id });
      const [x] = await tx.query(
        `SELECT
           COALESCE(SUM(l.status IN (${OPEN_SQL}) AND d.id IS NULL AND ${RULES_ALLOW}), 0) AS callable,
           COALESCE(SUM(l.status IN (${OPEN_SQL}) AND d.id IS NULL AND NOT ${RULES_ALLOW} AND NOT ${RULES_EXHAUSTED}), 0) AS waiting,
           COALESCE(SUM(d.id IS NOT NULL), 0) AS blocked,
           COALESCE(SUM(l.assigned_user_id IS NULL AND l.status = 'new'), 0) AS unassigned
         FROM leads l JOIN campaigns c ON c.tenant_id = :tenantId AND c.id = l.campaign_id LEFT JOIN dnc_numbers d ON d.tenant_id = :tenantId AND d.record_status = 1 AND d.phone = l.phone
         WHERE l.tenant_id = :tenantId AND l.record_status = 1 AND l.archived_at IS NULL AND l.campaign_id = :id`, { id, today: istDay() });
      const [cb] = await tx.query(`SELECT COUNT(*) AS n FROM callbacks b JOIN leads l ON l.tenant_id = :tenantId AND l.id = b.lead_id WHERE b.tenant_id = :tenantId AND b.status = 'pending' AND l.campaign_id = :id`, { id });
      return { byStatus: Object.fromEntries(by.map((r) => [r.status as string, Number(r.n)])), callable: Number(x.callable), blockedByDnc: Number(x.blocked), unassigned: Number(x.unassigned), callbacksWaiting: Number(cb.n), waiting: Number(x.waiting) };
    });
  }

  setAgents(actor: AuthUser, id: string, ids: string[], ctx: RequestContext) {
    return this.replaceLinks(actor, id, ids, ctx, 'campaign_agents', 'user_id', `SELECT id FROM users WHERE tenant_id = :tenantId AND record_status = 1 AND status = 'active' AND id IN (:ids)`, 'agents');
  }

  setTeams(actor: AuthUser, id: string, ids: string[], ctx: RequestContext) {
    return this.replaceLinks(actor, id, ids, ctx, 'campaign_teams', 'team_id', `SELECT id FROM teams WHERE tenant_id = :tenantId AND record_status = 1 AND id IN (:ids)`, 'teams');
  }

  setDispositions(actor: AuthUser, id: string, ids: string[], ctx: RequestContext) {
    return this.replaceLinks(actor, id, ids, ctx, 'campaign_dispositions', 'disposition_id', `SELECT id FROM dispositions WHERE tenant_id = :tenantId AND record_status = 1 AND id IN (:ids)`, 'dispositions');
  }

  remove(actor: AuthUser, id: string, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const c = await this.detail(tx, id);
      if (c.status === 'active') throw new BadRequestException('Pause or stop the campaign before deleting it');
      await tx.execute(`UPDATE leads SET campaign_id = NULL WHERE tenant_id = :tenantId AND campaign_id = :id`, { id });
      await tx.execute(`UPDATE campaigns SET deleted_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND id = :id`, { id });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'campaign.deleted', entityType: 'campaign', entityId: id }, ctx);
    });
  }

  private replaceLinks(actor: AuthUser, id: string, ids: string[], ctx: RequestContext, table: string, col: string, check: string, label: string) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const c = await this.detail(tx, id);
      if (c.status === 'stopped') throw new BadRequestException('A stopped campaign cannot be changed');
      const unique = [...new Set(ids)];
      if (unique.length) {
        const found = await tx.query(check, { ids: unique });
        if (found.length !== unique.length) throw new BadRequestException(`One or more ${label} were not found`);
      }
      await tx.execute(`DELETE FROM ${table} WHERE tenant_id = :tenantId AND campaign_id = :id`, { id });
      for (const x of unique) await tx.execute(`INSERT INTO ${table} (tenant_id, campaign_id, ${col}) VALUES (:tenantId, :id, :x)`, { id, x });
      await this.audit.log(tx, { actorUserId: actor.userId, action: `campaign.${label}_set`, entityType: 'campaign', entityId: id, metadata: { count: unique.length } }, ctx);
      return this.detail(tx, id);
    });
  }

  private async detail(tx: SqlRunner, id: string): Promise<CampaignDetail> {
    const [row] = await tx.query(`${VIEW_SQL} AND c.id = :id`, { id });
    if (!row) throw new NotFoundException('Campaign not found');
    const ids = async (table: string, col: string) => (await tx.query(`SELECT ${col} AS x FROM ${table} WHERE tenant_id = :tenantId AND campaign_id = :id`, { id })).map((r) => r.x as string);
    return { ...toView(row), agentIds: await ids('campaign_agents', 'user_id'), teamIds: await ids('campaign_teams', 'team_id'), dispositionIds: await ids('campaign_dispositions', 'disposition_id') };
  }

  /** The dialing rules and the skill, for the fields that were sent. A rule set to null is cleared. */
  private async setRules(tx: SqlRunner, id: string, dto: Pick<UpdateCampaignDto, 'maxAttempts' | 'maxAttemptsPerDay' | 'maxDaysAfterFirst' | 'minGapMinutes' | 'whenExhausted' | 'skillId'>) {
    const sets: string[] = [];
    const p: Record<string, unknown> = { id };
    const put = (col: string, key: string, v: unknown) => { sets.push(`${col} = :${key}`); p[key] = v ?? null; };
    if (dto.maxAttempts !== undefined) put('max_attempts', 'ma', dto.maxAttempts);
    if (dto.maxAttemptsPerDay !== undefined) put('max_attempts_per_day', 'mp', dto.maxAttemptsPerDay);
    if (dto.maxDaysAfterFirst !== undefined) put('max_days_after_first', 'md', dto.maxDaysAfterFirst);
    if (dto.minGapMinutes !== undefined) put('min_gap_minutes', 'mg', dto.minGapMinutes);
    if (dto.whenExhausted !== undefined) put('when_exhausted', 'we2', dto.whenExhausted);
    if (dto.skillId !== undefined) {
      if (dto.skillId && !(await tx.query(`SELECT 1 FROM skills WHERE tenant_id = :tenantId AND record_status = 1 AND id = :s`, { s: dto.skillId })).length) throw new BadRequestException('Skill not found');
      put('skill_id', 'sk', dto.skillId);
    }
    if (sets.length) await tx.execute(`UPDATE campaigns SET ${sets.join(', ')} WHERE tenant_id = :tenantId AND id = :id`, p);
  }

  private checkDates(startsAt?: string | null, endsAt?: string | null, ws?: string | null, we?: string | null) {
    if (startsAt && endsAt && new Date(endsAt) <= new Date(startsAt)) throw new BadRequestException('The end date must be after the start date');
    if (!!ws !== !!we) throw new BadRequestException('Give both the start and the end of the calling hours, or neither');
    if (ws && we && ws >= we) throw new BadRequestException('Calling hours must end after they start');
  }

  private duplicate(e: unknown) {
    return (e as { code?: string }).code === 'ER_DUP_ENTRY' ? new ConflictException('A campaign with this name already exists') : e;
  }
}

@ApiTags('campaigns')
@ApiBearerAuth()
@Controller({ path: 'campaigns', version: '1' })
export class CampaignsController {
  constructor(private readonly svc: CampaignsService) {}

  @Get() @RequirePermissions('campaigns:read')
  list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }

  @Get(':id') @RequirePermissions('campaigns:read')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u, id); }

  @Post() @RequirePermissions('campaigns:manage')
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateCampaignDto, @ReqContext() ctx: RequestContext) { return this.svc.create(u, dto, ctx); }

  @Patch(':id') @RequirePermissions('campaigns:manage')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCampaignDto, @ReqContext() ctx: RequestContext) { return this.svc.update(u, id, dto, ctx); }

  @Get(':id/queue') @RequirePermissions('campaigns:read')
  queue(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.queue(u, id); }

  @Post(':id/activate') @HttpCode(200) @RequirePermissions('campaigns:manage')
  activate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.setStatus(u, id, 'active', ctx); }

  @Post(':id/pause') @HttpCode(200) @RequirePermissions('campaigns:manage')
  pause(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.setStatus(u, id, 'paused', ctx); }

  @Post(':id/stop') @HttpCode(200) @RequirePermissions('campaigns:manage')
  stop(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.setStatus(u, id, 'stopped', ctx); }

  @Put(':id/agents') @RequirePermissions('campaigns:manage')
  setAgents(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: IdsDto, @ReqContext() ctx: RequestContext) { return this.svc.setAgents(u, id, dto.ids, ctx); }

  @Put(':id/teams') @RequirePermissions('campaigns:manage')
  setTeams(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: IdsDto, @ReqContext() ctx: RequestContext) { return this.svc.setTeams(u, id, dto.ids, ctx); }

  @Put(':id/dispositions') @RequirePermissions('campaigns:manage')
  setDispositions(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: IdsDto, @ReqContext() ctx: RequestContext) { return this.svc.setDispositions(u, id, dto.ids, ctx); }

  @Delete(':id') @HttpCode(204) @RequirePermissions('campaigns:manage')
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.remove(u, id, ctx); }
}
