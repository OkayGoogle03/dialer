import { Body, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import type { BroadcastView, MonitorAgent, MonitorOverview } from '@dialer/shared-types';
import { IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { Database, newId, SqlRunner } from '../database/database';
import { istDay, OPEN_SQL, RULES_ALLOW, RULES_EXHAUSTED } from '../leads/dialing-rules';

export class BroadcastDto {
  @ApiProperty() @IsString() @Length(2, 300) message: string;
  @ApiPropertyOptional({ description: 'minutes the message stays on agents\' screens (default 60)' }) @IsOptional() @IsInt() @Min(1) @Max(1440) minutes?: number;
}

const num = (v: unknown) => Number(v ?? 0);
/** Midnight of the tenant's day, as a moment: India time until tenants have their own zone. */
const dayStart = () => new Date(Date.parse(`${istDay()}T00:00:00Z`) - 330 * 60_000);
const MAX_CAMPAIGNS = 12;

const toBroadcast = (r: { id: unknown; message: unknown; created_at: Date; expires_at: Date } | undefined): BroadcastView | null =>
  r ? { id: r.id as string, message: r.message as string, createdAt: r.created_at.toISOString(), expiresAt: r.expires_at.toISOString() } : null;

/** The supervisor's view of the floor: who is doing what now, how the day is going, and the message sent to agents. */
@Injectable()
export class MonitorService {
  constructor(private readonly db: Database, private readonly audit: AuditService) {}

  overview(actor: AuthUser): Promise<MonitorOverview> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const from = dayStart();
      const staff = await tx.query(
        `SELECT s.user_id, s.state, s.since, u.display_name, t.name AS team_name FROM agent_states s
           JOIN users u ON u.tenant_id = :tenantId AND u.id = s.user_id AND u.record_status = 1
           LEFT JOIN teams t ON t.tenant_id = :tenantId AND t.id = u.team_id
          WHERE s.tenant_id = :tenantId AND s.state <> 'logged_out' ORDER BY u.display_name`);
      const today = await tx.query(
        `SELECT user_id, COUNT(*) AS calls, COALESCE(SUM(answered_at IS NOT NULL), 0) AS answered, COALESCE(SUM(billable_seconds), 0) AS talk
           FROM call_sessions WHERE tenant_id = :tenantId AND started_at >= :from AND user_id IS NOT NULL GROUP BY user_id`, { from });
      const live = await tx.query(
        `SELECT user_id, direction, from_number, to_number, started_at, answered_at FROM call_sessions
          WHERE tenant_id = :tenantId AND ended_at IS NULL AND status IN ('ringing', 'answered') AND started_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 6 HOUR) AND user_id IS NOT NULL
          ORDER BY started_at`);
      // what each agent chose after their calls today, newest first
      const chosen = await tx.query(
        `SELECT h.user_id, d.name, h.created_at, h.campaign_id FROM lead_history h JOIN dispositions d ON d.tenant_id = :tenantId AND d.id = h.disposition_id
          WHERE h.tenant_id = :tenantId AND h.kind = 'disposition' AND h.created_at >= :from ORDER BY h.created_at DESC, h.id DESC LIMIT 5000`, { from });
      const lastOutcome = new Map<string, { name: string; at: string }>();
      const campaignDone = new Map<string, number>();
      for (const r of chosen) {
        if (r.user_id && !lastOutcome.has(r.user_id as string)) lastOutcome.set(r.user_id as string, { name: r.name as string, at: (r.created_at as Date).toISOString() });
        if (r.campaign_id) campaignDone.set(r.campaign_id as string, (campaignDone.get(r.campaign_id as string) ?? 0) + 1);
      }
      const byUser = new Map(today.map((r) => [r.user_id as string, r]));
      const onCall = new Map(live.map((r) => [r.user_id as string, r]));
      const agents: MonitorAgent[] = staff.map((r) => {
        const t = byUser.get(r.user_id as string);
        const c = onCall.get(r.user_id as string);
        return {
          userId: r.user_id as string, displayName: r.display_name as string, teamName: (r.team_name as string) ?? null, state: r.state, since: r.since.toISOString(),
          lastOutcome: lastOutcome.get(r.user_id as string) ?? null,
          callsToday: num(t?.calls), answeredToday: num(t?.answered), talkSecondsToday: num(t?.talk),
          onCall: c ? { direction: c.direction === 'inbound' ? 'inbound' : 'outbound', number: ((c.direction === 'inbound' ? c.from_number : c.to_number) as string) ?? '', since: (c.answered_at ?? c.started_at).toISOString() } : null,
        };
      });

      const [all] = await tx.query(
        `SELECT COUNT(*) AS calls, COALESCE(SUM(answered_at IS NOT NULL), 0) AS answered, COALESCE(SUM(billable_seconds), 0) AS talk,
                COALESCE(SUM(direction = 'inbound' AND answered_at IS NULL AND status IN ('failed', 'completed')), 0) AS missed
           FROM call_sessions WHERE tenant_id = :tenantId AND started_at >= :from`, { from });
      const outcomes = (await tx.query(
        `SELECT d.name, COUNT(*) AS n FROM lead_history h JOIN dispositions d ON d.tenant_id = :tenantId AND d.id = h.disposition_id
          WHERE h.tenant_id = :tenantId AND h.kind = 'disposition' AND h.created_at >= :from GROUP BY d.id, d.name ORDER BY n DESC, d.name LIMIT 12`, { from }))
        .map((r) => ({ name: r.name as string, count: num(r.n) }));
      const campaigns = (await this.campaigns(tx)).map((c) => ({ ...c, outcomesToday: campaignDone.get(c.id) ?? 0 }));
      const byState: Record<string, number> = {};
      for (const a of agents) byState[a.state] = (byState[a.state] ?? 0) + 1;
      return {
        now: new Date().toISOString(), agents, byState,
        totals: { callsToday: num(all.calls), answeredToday: num(all.answered), missedToday: num(all.missed), avgTalkSeconds: num(all.answered) ? Math.round(num(all.talk) / num(all.answered)) : 0, activeCalls: live.length },
        outcomes, campaigns, broadcast: await this.current(tx),
      };
    });
  }

  /** One figure set for each running campaign, worked out in two queries however many campaigns there are. */
  private async campaigns(tx: SqlRunner): Promise<Omit<MonitorOverview['campaigns'][number], 'outcomesToday'>[]> {
    const rows = await tx.query(
      `SELECT c.id, c.name,
              COALESCE(SUM(l.status IN (${OPEN_SQL}) AND d.id IS NULL AND ${RULES_ALLOW}), 0) AS callable,
              COALESCE(SUM(l.status IN (${OPEN_SQL}) AND d.id IS NULL AND NOT ${RULES_ALLOW} AND NOT ${RULES_EXHAUSTED}), 0) AS waiting,
              COALESCE(SUM(l.assigned_user_id IS NULL AND l.status = 'new'), 0) AS unassigned
         FROM campaigns c LEFT JOIN leads l ON l.tenant_id = :tenantId AND l.campaign_id = c.id AND l.record_status = 1 AND l.archived_at IS NULL
         LEFT JOIN dnc_numbers d ON d.tenant_id = :tenantId AND d.record_status = 1 AND d.phone = l.phone
        WHERE c.tenant_id = :tenantId AND c.record_status = 1 AND c.status = 'active' GROUP BY c.id, c.name ORDER BY c.name LIMIT ${MAX_CAMPAIGNS}`, { today: istDay() });
    if (!rows.length) return [];
    const cbs = await tx.query(
      `SELECT l.campaign_id, COUNT(*) AS n FROM callbacks b JOIN leads l ON l.tenant_id = :tenantId AND l.id = b.lead_id
        WHERE b.tenant_id = :tenantId AND b.status = 'pending' AND l.campaign_id IN (:ids) GROUP BY l.campaign_id`, { ids: rows.map((r) => r.id) });
    const cb = new Map(cbs.map((r) => [r.campaign_id as string, num(r.n)]));
    return rows.map((r) => ({ id: r.id as string, name: r.name as string, callable: num(r.callable), waiting: num(r.waiting), unassigned: num(r.unassigned), callbacksWaiting: cb.get(r.id as string) ?? 0 }));
  }

  /** The newest message that has not expired. */
  private async current(tx: SqlRunner): Promise<BroadcastView | null> {
    const [r] = await tx.query(`SELECT id, message, created_at, expires_at FROM broadcasts WHERE tenant_id = :tenantId AND expires_at > UTC_TIMESTAMP(3) ORDER BY created_at DESC, id DESC LIMIT 1`);
    return toBroadcast(r as never);
  }

  latest(actor: AuthUser): Promise<BroadcastView | null> {
    return this.db.withTenant(actor.tenantId, (tx) => this.current(tx));
  }

  send(actor: AuthUser, dto: BroadcastDto, ctx: RequestContext): Promise<BroadcastView> {
    const message = dto.message.normalize('NFC').trim().replace(/\s+/g, ' ');
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const id = newId();
      await tx.execute(`INSERT INTO broadcasts (id, tenant_id, message, created_by, expires_at) VALUES (:id, :tenantId, :m, :u, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL :min MINUTE))`,
        { id, m: message, u: actor.userId, min: dto.minutes ?? 60 });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'broadcast.sent', entityType: 'broadcast', entityId: id }, ctx);
      return (await this.current(tx))!;
    });
  }

  clear(actor: AuthUser, id: string, ctx: RequestContext): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const r = await tx.execute(`UPDATE broadcasts SET expires_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND id = :id AND expires_at > UTC_TIMESTAMP(3)`, { id });
      if (!r.affectedRows) throw new NotFoundException('That message is not on the screens');
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'broadcast.cleared', entityType: 'broadcast', entityId: id }, ctx);
    });
  }
}

@ApiTags('monitor')
@ApiBearerAuth()
@Controller({ path: 'monitor', version: '1' })
export class MonitorController {
  constructor(private readonly svc: MonitorService) {}

  @Get('overview') @RequirePermissions('calls:monitor')
  overview(@CurrentUser() u: AuthUser) { return this.svc.overview(u); }

  /** Every agent reads the current message; only a supervisor sends or clears one. */
  @Get('broadcast') @RequirePermissions('calls:make')
  latest(@CurrentUser() u: AuthUser) { return this.svc.latest(u).then((b) => b ?? { id: null }); }

  @Post('broadcast') @RequirePermissions('calls:monitor')
  send(@CurrentUser() u: AuthUser, @Body() dto: BroadcastDto, @ReqContext() ctx: RequestContext) { return this.svc.send(u, dto, ctx); }

  @Delete('broadcast/:id') @HttpCode(204) @RequirePermissions('calls:monitor')
  clear(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.clear(u, id, ctx); }
}
