import { BadRequestException, Body, Controller, Get, HttpCode, Injectable, NotFoundException, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import type { AgentLiveView, AgentStateView, CallerLookup, CampaignType, DispositionView, MissedCall, NextLead } from '@dialer/shared-types';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { Database, newId, SqlRunner } from '../database/database';
import { DispositionsService } from '../leads/dispositions';
import { dncKey } from '../leads/eligibility';
import { istDay, retireExhausted, RULES_ALLOW } from '../leads/dialing-rules';
import { LeadsService } from '../leads/leads';
import { numberMasker } from '../leads/mask-numbers';
import { AGENT_STATES, AgentState, canSetManually, currentState, writeState } from './agent-state';

/** Campaign calling hours are the tenant's local clock. Until tenants have their own time zone this is India Standard Time (UTC+5:30). */
export const CAMPAIGN_UTC_OFFSET_MINUTES = 330;
export const localHhmm = (now = Date.now()) => new Date(now + CAMPAIGN_UTC_OFFSET_MINUTES * 60_000).toISOString().slice(11, 16);

export class SetStateDto { @ApiProperty({ enum: AGENT_STATES }) @IsIn([...AGENT_STATES]) state: AgentState }
export class DialTargetDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() leadId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() callId?: string;
  /** One of the lead's other numbers; the main number is used when it is left out. */
  @ApiPropertyOptional() @IsOptional() @IsUUID() numberId?: string;
}
export class NextLeadDto { @ApiPropertyOptional() @IsOptional() @IsUUID() campaignId?: string }

// Reusable pieces of the "who may be called next" rule. Each table reference carries its own :tenantId.
const NOT_LISTED = `NOT EXISTS (SELECT 1 FROM dnc_numbers d WHERE d.tenant_id = :tenantId AND d.record_status = 1 AND d.phone = l.phone)`;
const NO_FUTURE_CALLBACK = `NOT EXISTS (SELECT 1 FROM callbacks b WHERE b.tenant_id = :tenantId AND b.lead_id = l.id AND b.status = 'pending' AND b.scheduled_at > UTC_TIMESTAMP(3))`;
const CAMPAIGN_OPEN = `c.status = 'active' AND c.record_status = 1 AND (c.starts_at IS NULL OR c.starts_at <= UTC_TIMESTAMP(3)) AND (c.ends_at IS NULL OR c.ends_at > UTC_TIMESTAMP(3))
  AND (c.window_start IS NULL OR (:hhmm >= c.window_start AND :hhmm < c.window_end))`;
const IS_MEMBER = `(EXISTS (SELECT 1 FROM campaign_agents ca WHERE ca.tenant_id = :tenantId AND ca.campaign_id = c.id AND ca.user_id = :me)
  OR EXISTS (SELECT 1 FROM campaign_teams ct JOIN users tu ON tu.tenant_id = :tenantId AND tu.id = :me AND tu.team_id = ct.team_id WHERE ct.tenant_id = :tenantId AND ct.campaign_id = c.id))`;

// A campaign that asks for a skill is offered only to agents who have it.
const HAS_SKILL = `(c.skill_id IS NULL OR EXISTS (SELECT 1 FROM user_skills us WHERE us.tenant_id = :tenantId AND us.skill_id = c.skill_id AND us.user_id = :me))`;

@Injectable()
export class AgentService {
  constructor(private readonly db: Database, private readonly audit: AuditService, private readonly leads: LeadsService, private readonly dispositions: DispositionsService) {}

  getState(actor: AuthUser): Promise<AgentStateView> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const s = await currentState(tx, actor.userId);
      return { state: s?.state ?? 'logged_out', since: (s?.since ?? new Date()).toISOString() };
    });
  }

  setState(actor: AuthUser, to: AgentState, ctx: RequestContext): Promise<AgentStateView> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const from = (await currentState(tx, actor.userId))?.state ?? 'logged_out';
      if (from !== to && !canSetManually(from, to)) {
        throw new BadRequestException(from === 'ringing' || from === 'in_call' ? 'Finish the call before changing your state' : `You cannot change from ${from.replace(/_/g, ' ')} to ${to.replace(/_/g, ' ')}`);
      }
      await writeState(tx, actor.userId, to);
      if (to === 'available' && from === 'logged_out') await this.audit.log(tx, { actorUserId: actor.userId, action: 'agent.login', entityType: 'user', entityId: actor.userId }, ctx);
      if (to === 'logged_out') await this.audit.log(tx, { actorUserId: actor.userId, action: 'agent.logout', entityType: 'user', entityId: actor.userId }, ctx);
      const s = await currentState(tx, actor.userId);
      return { state: s!.state, since: s!.since.toISOString() };
    });
  }

  /** Every agent that has a state, for the supervisor's live view. */
  live(actor: AuthUser): Promise<AgentLiveView[]> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const rows = await tx.query(
        `SELECT s.user_id, s.state, s.since, u.display_name, t.name AS team_name FROM agent_states s
           JOIN users u ON u.tenant_id = :tenantId AND u.id = s.user_id AND u.record_status = 1
           LEFT JOIN teams t ON t.tenant_id = :tenantId AND t.id = u.team_id
          WHERE s.tenant_id = :tenantId AND s.state <> 'logged_out' ORDER BY u.display_name`);
      return rows.map((r) => ({ userId: r.user_id, state: r.state, since: r.since.toISOString(), displayName: r.display_name, teamName: r.team_name ?? null }));
    });
  }

  /**
   * The next person this agent should call:
   *  1. a callback that is due,
   *  2. a lead already given to the agent,
   *  3. an unassigned lead from an active campaign the agent works on (claimed in one step, so two agents never get the same lead).
   * Leads on the Do Not Call list, archived leads, leads waiting for a later callback and campaigns outside their hours or dates are skipped.
   */
  async nextLead(actor: AuthUser, campaignId: string | undefined, ctx: RequestContext): Promise<NextLead> {
    const hhmm = localHhmm();
    const found = await this.db.withTenant(actor.tenantId, async (tx) => {
      await retireExhausted(tx); // leads that have used up their campaign's attempts leave the queue first
      const base = { me: actor.userId, hhmm, today: istDay(), ...(campaignId ? { cid: campaignId } : {}) };
      const only = campaignId ? ' AND l.campaign_id = :cid' : '';
      const campaignOk = `(l.campaign_id IS NULL OR (${CAMPAIGN_OPEN}))`;
      const LIVE = `l.tenant_id = :tenantId AND l.record_status = 1 AND l.archived_at IS NULL AND ${NOT_LISTED}`;

      // 1. a callback that is due
      const [due] = await tx.query(
        `SELECT l.id FROM callbacks b JOIN leads l ON l.tenant_id = :tenantId AND l.id = b.lead_id LEFT JOIN campaigns c ON c.tenant_id = :tenantId AND c.id = l.campaign_id
          WHERE b.tenant_id = :tenantId AND b.status = 'pending' AND b.user_id = :me AND b.scheduled_at <= UTC_TIMESTAMP(3) AND ${LIVE}${only} AND ${campaignOk}
          ORDER BY b.scheduled_at LIMIT 1`, base);
      if (due) return { id: due.id as string, reason: 'A callback you promised is due' };

      // 2. a lead already given to the agent
      const [own] = await tx.query(
        `SELECT l.id FROM leads l LEFT JOIN campaigns c ON c.tenant_id = :tenantId AND c.id = l.campaign_id
          WHERE ${LIVE} AND l.assigned_user_id = :me AND l.status IN ('assigned', 'new', 'pending', 'no_answer')${only} AND ${campaignOk} AND ${NO_FUTURE_CALLBACK} AND ${RULES_ALLOW}
          ORDER BY FIELD(l.status, 'assigned', 'new', 'pending', 'no_answer'), l.created_at, l.id LIMIT 1`, base);
      if (own) return { id: own.id as string, reason: 'A lead given to you' };

      // 3. claim an unassigned lead from a campaign the agent works on
      const pool = await tx.query(
        `SELECT l.id FROM leads l JOIN campaigns c ON c.tenant_id = :tenantId AND c.id = l.campaign_id
          WHERE ${LIVE} AND l.assigned_user_id IS NULL AND l.status = 'new'${only} AND ${CAMPAIGN_OPEN} AND ${IS_MEMBER} AND ${RULES_ALLOW} AND ${HAS_SKILL}
          ORDER BY l.created_at, l.id LIMIT 5`, base);
      for (const cand of pool) {
        const r = await tx.execute(`UPDATE leads SET assigned_user_id = :me, status = 'assigned' WHERE tenant_id = :tenantId AND id = :id AND assigned_user_id IS NULL AND record_status = 1`, { id: cand.id, me: actor.userId });
        if (r.affectedRows === 1) {
          await tx.execute(`INSERT INTO lead_history (id, tenant_id, lead_id, kind, user_id, summary) VALUES (:id, :tenantId, :l, 'assigned', :u, 'Given to the agent as the next lead')`, { id: newId(), l: cand.id, u: actor.userId });
          return { id: cand.id as string, reason: 'The next lead in your campaign' };
        }
      }
      return null;
    });
    if (!found) throw new NotFoundException('No lead to call right now');
    const lead = await this.leads.get(actor, found.id);
    await this.dispositions.ensure(actor.tenantId);
    const out = await this.db.withTenant(actor.tenantId, async (tx) => this.context(tx, lead.campaignId));
    await this.db.withTenant(actor.tenantId, (tx) => this.audit.log(tx, { actorUserId: actor.userId, action: 'agent.next_lead', entityType: 'lead', entityId: lead.id, metadata: { reason: found.reason } }, ctx));
    return { lead, campaign: out.campaign, dispositions: out.dispositions, reason: found.reason };
  }

  /**
   * The number to call, for the Call button on a lead or a missed call. When numbers are hidden the screen shows them masked, so the
   * real one is given only now, to the agent the lead or the missed call belongs to, and each time is written to the audit log.
   */
  dialTarget(actor: AuthUser, dto: DialTargetDto, ctx: RequestContext): Promise<{ number: string }> {
    if (!!dto.leadId === !!dto.callId) throw new BadRequestException('Give a lead or a missed call');
    if (dto.numberId && !dto.leadId) throw new BadRequestException('A number belongs to a lead');
    return this.db.withTenant(actor.tenantId, async (tx) => {
      let number: string | null = null;
      if (dto.leadId) {
        const [l] = await tx.query(`SELECT phone, assigned_user_id FROM leads WHERE tenant_id = :tenantId AND id = :id AND record_status = 1`, { id: dto.leadId });
        if (l && (l.assigned_user_id === actor.userId || actor.permissions.has('contacts:manage'))) {
          number = l.phone as string;
          if (dto.numberId) {
            const [x] = await tx.query(`SELECT phone FROM lead_numbers WHERE tenant_id = :tenantId AND lead_id = :id AND id = :n`, { id: dto.leadId, n: dto.numberId });
            number = x ? (x.phone as string) : null;
          }
        }
      } else {
        const [c] = await tx.query(`SELECT from_number FROM call_sessions WHERE tenant_id = :tenantId AND id = :id AND direction = 'inbound' AND user_id = :me`, { id: dto.callId, me: actor.userId });
        if (c) number = c.from_number as string;
      }
      if (!number) throw new NotFoundException('Nothing to call');
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'number.revealed_for_call', entityType: dto.leadId ? 'lead' : 'call', entityId: (dto.leadId ?? dto.callId)! }, ctx);
      return { number };
    });
  }

  /** Who is calling: the lead behind a phone number, so the agent sees the customer while the phone rings. */
  lookup(actor: AuthUser, raw: string): Promise<CallerLookup> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const none: CallerLookup = { found: false, leadId: null, name: null, status: null, campaignName: null, assignedToMe: false };
      const key = dncKey(raw);
      if (!key) return none;
      const [l] = await tx.query(
        `SELECT l.id, l.name, l.status, l.assigned_user_id, c.name AS campaign_name FROM leads l LEFT JOIN campaigns c ON c.tenant_id = :tenantId AND c.id = l.campaign_id
          WHERE l.tenant_id = :tenantId AND l.record_status = 1 AND (l.phone = :p OR EXISTS (SELECT 1 FROM lead_numbers n WHERE n.tenant_id = :tenantId AND n.lead_id = l.id AND n.phone = :p)) LIMIT 1`, { p: key });
      return l ? { found: true, leadId: l.id, name: l.name, status: l.status, campaignName: l.campaign_name ?? null, assignedToMe: l.assigned_user_id === actor.userId } : none;
    });
  }

  /** Calls that rang an agent and were never answered, newest first. Supervisors (calls:read_all) see every agent's. */
  missedCalls(actor: AuthUser): Promise<MissedCall[]> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const all = actor.permissions.has('calls:read_all');
      const rows = await tx.query(
        `SELECT s.id, s.from_number, s.started_at, u.display_name FROM call_sessions s LEFT JOIN users u ON u.tenant_id = :tenantId AND u.id = s.user_id
          WHERE s.tenant_id = :tenantId AND s.direction = 'inbound' AND s.answered_at IS NULL AND s.status IN ('failed', 'completed')
            AND s.started_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 7 DAY)${all ? '' : ' AND s.user_id = :me'} ORDER BY s.started_at DESC LIMIT 50`, { me: actor.userId });
      const keys = [...new Set(rows.map((r) => dncKey(r.from_number as string)).filter((k): k is string => !!k))];
      const names = new Map<string, string>();
      if (keys.length) for (const l of await tx.query(`SELECT phone, name FROM leads WHERE tenant_id = :tenantId AND record_status = 1 AND phone IN (:k)`, { k: keys })) names.set(l.phone as string, l.name as string);
      const mask = await numberMasker(tx, actor);
      return rows.map((r) => ({ id: r.id, from: mask(r.from_number) ?? '', at: new Date(r.started_at).toISOString(), leadName: names.get(dncKey(r.from_number) ?? '') ?? null, agentName: r.display_name ?? null }));
    });
  }

  /** The script and the call outcomes the agent may pick for a lead in this campaign. */
  private async context(tx: SqlRunner, campaignId: string | null): Promise<{ campaign: NextLead['campaign']; dispositions: DispositionView[] }> {
    const all: DispositionView[] = (await tx.query(`SELECT id, code, name, lead_status, requires_callback, is_system, active, sort_order FROM dispositions WHERE tenant_id = :tenantId AND record_status = 1 AND active = 1 ORDER BY sort_order, name`))
      .map((r) => ({ id: r.id, code: r.code, name: r.name, leadStatus: r.lead_status, requiresCallback: !!r.requires_callback, isSystem: !!r.is_system, active: true, sortOrder: Number(r.sort_order) }));
    if (!campaignId) return { campaign: null, dispositions: all };
    const [c] = await tx.query(`SELECT id, name, type, script FROM campaigns WHERE tenant_id = :tenantId AND record_status = 1 AND id = :c`, { c: campaignId });
    const allowed = (await tx.query(`SELECT disposition_id FROM campaign_dispositions WHERE tenant_id = :tenantId AND campaign_id = :c`, { c: campaignId })).map((r) => r.disposition_id as string);
    return {
      campaign: c ? { id: c.id, name: c.name, type: c.type as CampaignType, script: c.script } : null,
      dispositions: allowed.length ? all.filter((d) => allowed.includes(d.id)) : all,
    };
  }
}

@ApiTags('agent')
@ApiBearerAuth()
@Controller({ path: 'agent', version: '1' })
export class AgentController {
  constructor(private readonly svc: AgentService) {}

  @Get('state') @RequirePermissions('calls:make')
  state(@CurrentUser() u: AuthUser) { return this.svc.getState(u); }

  @Post('state') @HttpCode(200) @RequirePermissions('calls:make')
  setState(@CurrentUser() u: AuthUser, @Body() dto: SetStateDto, @ReqContext() ctx: RequestContext) { return this.svc.setState(u, dto.state, ctx); }

  @Get('live') @RequirePermissions('calls:monitor')
  live(@CurrentUser() u: AuthUser) { return this.svc.live(u); }

  @Get('caller') @RequirePermissions('calls:make')
  caller(@CurrentUser() u: AuthUser, @Query('phone') phone = '') { return this.svc.lookup(u, phone); }

  @Get('missed-calls') @RequirePermissions('calls:make')
  missed(@CurrentUser() u: AuthUser) { return this.svc.missedCalls(u); }

  @Post('dial-target') @HttpCode(200) @RequirePermissions('calls:make')
  dialTarget(@CurrentUser() u: AuthUser, @Body() dto: DialTargetDto, @ReqContext() ctx: RequestContext) { return this.svc.dialTarget(u, dto, ctx); }

  @Post('next-lead') @HttpCode(200) @RequirePermissions('calls:make')
  next(@CurrentUser() u: AuthUser, @Body() dto: NextLeadDto, @ReqContext() ctx: RequestContext) { return this.svc.nextLead(u, dto.campaignId, ctx); }
}
