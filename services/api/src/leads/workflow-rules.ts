import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min } from 'class-validator';
import { LEAD_STATUSES } from '@dialer/shared-types';
import type { WorkflowRuleView } from '@dialer/shared-types';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { Database, newId, Row, SqlRunner } from '../database/database';
import { scheduleCallbackInTx } from './callbacks';
import { dncKey } from './eligibility';
import { MailService } from '../auth/mail.service';
import { IntegrationsService } from '../integrations/integrations';

/** A message a rule wants to send to the customer. It goes out only after the outcome has been saved. */
export interface Outgoing { leadId: string; userId: string; rule: string; channel: 'email' | 'sms'; to: string; text: string }
const CHANNEL = { email: 'e-mail', sms: 'SMS' } as const;

export const WORKFLOW_ACTIONS = ['callback', 'status', 'notice', 'email', 'sms'] as const;
const MAX_RULES = 30;

export class WorkflowRuleDto {
  @ApiProperty() @IsString() @Length(1, 80) name: string;
  @ApiProperty() @IsUUID() dispositionId: string;
  @ApiProperty({ enum: WORKFLOW_ACTIONS }) @IsIn([...WORKFLOW_ACTIONS]) action: (typeof WORKFLOW_ACTIONS)[number];
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(168) callbackHours?: number;
  @ApiPropertyOptional() @IsOptional() @IsIn([...LEAD_STATUSES]) status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) message?: string;
}
export class WorkflowActiveDto { @ApiProperty() @IsBoolean() active: boolean }

const view = (r: Row): WorkflowRuleView => ({
  id: r.id, name: r.name, dispositionId: r.disposition_id, dispositionName: r.disposition_name ?? null, action: r.action,
  callbackHours: r.callback_hours ?? null, status: r.status ?? null, message: r.message ?? null, active: !!r.active,
});

/**
 * Runs the company's rules for the outcome just saved, inside the same transaction. Rules never start other rules.
 * A "callback" rule steps aside when the agent already chose a follow-up time, because the agent's own choice comes first.
 */
export async function runWorkflowRules(
  tx: SqlRunner, actor: { userId: string }, lead: { id: string; assigned_user_id: string | null; phone?: string | null; email?: string | null }, dispositionId: string, agentSetFollowUp: boolean, outbox: Outgoing[] = [],
): Promise<string[]> {
  const rules = await tx.query(`SELECT * FROM workflow_rules WHERE tenant_id = :tenantId AND disposition_id = :d AND active = 1 ORDER BY created_at, id`, { d: dispositionId });
  const done: string[] = [];
  const note = (text: string) => tx.execute(`INSERT INTO lead_history (id, tenant_id, lead_id, kind, user_id, summary) VALUES (:id, :tenantId, :l, 'rule', :u, :s)`, { id: newId(), l: lead.id, u: actor.userId, s: text.slice(0, 500) });
  for (const r of rules) {
    if (r.action === 'callback') {
      if (agentSetFollowUp) continue;
      const when = new Date(Date.now() + Number(r.callback_hours) * 3_600_000);
      await scheduleCallbackInTx(tx, actor.userId, lead, when, `By rule: ${r.name}`.slice(0, 300));
      await tx.execute(`UPDATE leads SET next_follow_up_at = :w WHERE tenant_id = :tenantId AND id = :l`, { w: when, l: lead.id });
      await note(`Rule "${r.name}": callback planned in ${r.callback_hours} hour${Number(r.callback_hours) === 1 ? '' : 's'}`);
    } else if (r.action === 'status') {
      await tx.execute(`UPDATE leads SET status = :s WHERE tenant_id = :tenantId AND id = :l`, { s: r.status, l: lead.id });
      await note(`Rule "${r.name}": status changed to ${r.status}`);
    } else if (r.action === 'notice') {
      await tx.execute(`INSERT INTO workflow_notices (id, tenant_id, lead_id, rule_name, message) VALUES (:id, :tenantId, :l, :n, :m)`, { id: newId(), l: lead.id, n: r.name, m: r.message });
      await note(`Rule "${r.name}": supervisors told`);
    } else if (r.action === 'email' || r.action === 'sms') {
      const channel = r.action as 'email' | 'sms';
      const key = dncKey(lead.phone ?? '');
      const to = channel === 'email' ? lead.email : key;
      const [consent] = key ? await tx.query(`SELECT status FROM consents WHERE tenant_id = :tenantId AND phone = :p AND type = :t ORDER BY created_at DESC, id DESC LIMIT 1`, { p: key, t: channel }) : [];
      if (!to) await note(`Rule "${r.name}": no ${CHANNEL[channel]} sent, the lead has no ${channel === 'email' ? 'e-mail address' : 'mobile number'}`);
      else if (consent?.status === 'withdrawn') await note(`Rule "${r.name}": no ${CHANNEL[channel]} sent, the customer withdrew consent`);
      else outbox.push({ leadId: lead.id, userId: actor.userId, rule: r.name as string, channel, to, text: r.message as string });
    } else continue;
    done.push(r.name as string);
  }
  return done;
}

@Injectable()
export class WorkflowRulesService {
  constructor(private readonly db: Database, private readonly audit: AuditService, private readonly mail: MailService, private readonly integrations: IntegrationsService) {}

  /** Sends what the rules asked for and writes on each lead what really happened. Never throws: the outcome is already saved. */
  async send(tenantId: string, outbox: Outgoing[]) {
    for (const m of outbox) {
      let result: string;
      try {
        if (m.channel === 'sms') result = await this.integrations.sendSms(tenantId, m.to, m.text);
        else if (!this.mail.enabled) result = 'not sent, e-mail is not set up';
        else {
          const [company] = await this.db.withTenant(tenantId, (tx) => tx.query(`SELECT name FROM tenants WHERE id = :tenantId`));
          await this.mail.send(m.to, `Message from ${company?.name ?? 'us'}`, m.text);
          result = 'sent';
        }
      } catch {
        result = 'not sent, the server could not be used';
      }
      await this.db.withTenant(tenantId, (tx) => tx.execute(`INSERT INTO lead_history (id, tenant_id, lead_id, kind, user_id, summary) VALUES (:id, :tenantId, :l, 'rule', :u, :s)`,
        { id: newId(), l: m.leadId, u: m.userId, s: `Rule "${m.rule}": ${CHANNEL[m.channel]} ${result}`.slice(0, 500) })).catch(() => undefined);
    }
  }

  list(actor: AuthUser): Promise<WorkflowRuleView[]> {
    return this.db.withTenant(actor.tenantId, async (tx) => (await tx.query(
      `SELECT r.*, d.name AS disposition_name FROM workflow_rules r LEFT JOIN dispositions d ON d.tenant_id = :tenantId AND d.id = r.disposition_id
        WHERE r.tenant_id = :tenantId ORDER BY r.created_at, r.id`)).map(view));
  }

  create(actor: AuthUser, dto: WorkflowRuleDto, ctx: RequestContext): Promise<WorkflowRuleView> {
    if (dto.action === 'callback' && !dto.callbackHours) throw new BadRequestException('Say after how many hours to call back');
    if (dto.action === 'status' && !dto.status) throw new BadRequestException('Choose the status to change to');
    if (dto.action === 'notice' && !dto.message?.trim()) throw new BadRequestException('Write the message for the supervisors');
    if ((dto.action === 'email' || dto.action === 'sms') && !dto.message?.trim()) throw new BadRequestException('Write the message for the customer');
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [d] = await tx.query(`SELECT 1 FROM dispositions WHERE tenant_id = :tenantId AND id = :d`, { d: dto.dispositionId });
      if (!d) throw new BadRequestException('Outcome not found');
      const [c] = await tx.query(`SELECT COUNT(*) AS n FROM workflow_rules WHERE tenant_id = :tenantId`);
      if (Number(c.n) >= MAX_RULES) throw new BadRequestException(`A company can have ${MAX_RULES} rules at most`);
      const id = newId();
      await tx.execute(
        `INSERT INTO workflow_rules (id, tenant_id, name, disposition_id, action, callback_hours, status, message, created_by) VALUES (:id, :tenantId, :n, :d, :a, :h, :s, :m, :by)`,
        { id, n: dto.name.trim(), d: dto.dispositionId, a: dto.action, h: dto.action === 'callback' ? dto.callbackHours : null, s: dto.action === 'status' ? dto.status : null, m: ['notice', 'email', 'sms'].includes(dto.action) ? dto.message!.trim() : null, by: actor.userId });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'workflow.rule_created', entityType: 'workflow_rule', entityId: id }, ctx);
      const [row] = await tx.query(`SELECT r.*, d.name AS disposition_name FROM workflow_rules r LEFT JOIN dispositions d ON d.tenant_id = :tenantId AND d.id = r.disposition_id WHERE r.tenant_id = :tenantId AND r.id = :id`, { id });
      return view(row);
    });
  }

  setActive(actor: AuthUser, id: string, active: boolean, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const r = await tx.execute(`UPDATE workflow_rules SET active = :a WHERE tenant_id = :tenantId AND id = :id`, { id, a: active ? 1 : 0 });
      if (!r.affectedRows) throw new NotFoundException('Rule not found');
      await this.audit.log(tx, { actorUserId: actor.userId, action: active ? 'workflow.rule_on' : 'workflow.rule_off', entityType: 'workflow_rule', entityId: id }, ctx);
    });
  }

  remove(actor: AuthUser, id: string, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const r = await tx.execute(`DELETE FROM workflow_rules WHERE tenant_id = :tenantId AND id = :id`, { id });
      if (!r.affectedRows) throw new NotFoundException('Rule not found');
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'workflow.rule_deleted', entityType: 'workflow_rule', entityId: id }, ctx);
    });
  }
}

@ApiTags('workflow')
@ApiBearerAuth()
@Controller({ path: 'workflow-rules', version: '1' })
export class WorkflowRulesController {
  constructor(private readonly svc: WorkflowRulesService) {}

  @Get() @RequirePermissions('tenant:manage')
  list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }

  @Post() @RequirePermissions('tenant:manage')
  create(@CurrentUser() u: AuthUser, @Body() dto: WorkflowRuleDto, @ReqContext() ctx: RequestContext) { return this.svc.create(u, dto, ctx); }

  @Put(':id/active') @HttpCode(204) @RequirePermissions('tenant:manage')
  active(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: WorkflowActiveDto, @ReqContext() ctx: RequestContext) { return this.svc.setActive(u, id, dto.active, ctx); }

  @Delete(':id') @HttpCode(204) @RequirePermissions('tenant:manage')
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.remove(u, id, ctx); }
}
