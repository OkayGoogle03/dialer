import { Masker, numberMasker } from './mask-numbers';
import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { CALLBACK_STATUSES, type CallbackView } from '@dialer/shared-types';
import { IsDateString, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { Database, newId, Row, SqlRunner } from '../database/database';
import { IntegrationsService } from '../integrations/integrations';

export class CreateCallbackDto {
  @ApiProperty() @IsUUID() leadId: string;
  @ApiProperty() @IsDateString() scheduledAt: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) note?: string;
  @ApiPropertyOptional({ description: 'Agent who will call. Defaults to the lead\'s agent, then to you.' }) @IsOptional() @IsUUID() userId?: string;
}
export class UpdateCallbackDto {
  @ApiPropertyOptional() @IsOptional() @IsDateString() scheduledAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) note?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() userId?: string;
}
export interface CallbackQuery { status?: string; scope?: string; page?: string; pageSize?: string }

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const SQL = `
  SELECT b.*, l.name AS lead_name, l.phone AS lead_phone, u.display_name AS user_name
    FROM callbacks b
    JOIN leads l ON l.tenant_id = :tenantId AND l.id = b.lead_id
    LEFT JOIN users u ON u.tenant_id = :tenantId AND u.id = b.user_id
   WHERE b.tenant_id = :tenantId`;
const toView = (r: Row, mask?: Masker): CallbackView => ({
  id: r.id, leadId: r.lead_id, leadName: r.lead_name, leadPhone: mask ? mask(r.lead_phone) ?? '' : r.lead_phone, userId: r.user_id, userName: r.user_name ?? null, scheduledAt: r.scheduled_at.toISOString(),
  status: r.status, overdue: r.status === 'pending' && r.scheduled_at.getTime() < Date.now(), note: r.note, completedAt: iso(r.completed_at),
});

/** Called from the lead's call outcome: one open callback per lead, so a new time replaces the old one. */
export async function scheduleCallbackInTx(tx: SqlRunner, actorUserId: string, lead: { id: string; assigned_user_id: string | null }, when: Date, note: string | null) {
  await tx.execute(`UPDATE callbacks SET status = 'cancelled' WHERE tenant_id = :tenantId AND lead_id = :l AND status = 'pending'`, { l: lead.id });
  const id = newId();
  await tx.execute(`INSERT INTO callbacks (id, tenant_id, lead_id, user_id, scheduled_at, note, created_by) VALUES (:id, :tenantId, :l, :u, :w, :n, :by)`,
    { id, l: lead.id, u: lead.assigned_user_id ?? actorUserId, w: when, n: note, by: actorUserId });
  return id;
}

@Injectable()
export class CallbacksService {
  constructor(private readonly db: Database, private readonly audit: AuditService) {}

  private seesAll = (a: AuthUser) => a.permissions.has('contacts:manage');

  list(actor: AuthUser, f: CallbackQuery) {
    const status = f.status ?? 'pending';
    if (status !== 'all' && !(CALLBACK_STATUSES as readonly string[]).includes(status)) throw new BadRequestException('Unknown status');
    const page = Math.max(1, Number(f.page) || 1);
    const size = Math.min(250, Math.max(1, Number(f.pageSize) || 50));
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const p: Record<string, unknown> = {};
      let sql = '';
      if (status !== 'all') { sql += ' AND b.status = :st'; p.st = status; }
      if (!this.seesAll(actor) || f.scope !== 'all') { sql += ' AND b.user_id = :me'; p.me = actor.userId; }
      const [{ n, due }] = await tx.query(`SELECT COUNT(*) AS n, COALESCE(SUM(b.status = 'pending' AND b.scheduled_at <= UTC_TIMESTAMP(3)), 0) AS due FROM callbacks b WHERE b.tenant_id = :tenantId${sql}`, p);
      const rows = await tx.query(`${SQL}${sql} ORDER BY b.status = 'pending' DESC, b.scheduled_at ${status === 'pending' ? 'ASC' : 'DESC'}, b.id LIMIT ${size} OFFSET ${(page - 1) * size}`, p);
      const mask = await numberMasker(tx, actor);
      return { items: rows.map((r) => toView(r, mask)), total: Number(n), due: Number(due) };
    });
  }

  create(actor: AuthUser, dto: CreateCallbackDto, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const when = new Date(dto.scheduledAt);
      if (when.getTime() <= Date.now()) throw new BadRequestException('Choose a time in the future');
      const [lead] = await tx.query(`SELECT id, assigned_user_id, archived_at FROM leads WHERE tenant_id = :tenantId AND record_status = 1 AND id = :l`, { l: dto.leadId });
      if (!lead || (!this.seesAll(actor) && lead.assigned_user_id !== actor.userId)) throw new NotFoundException('Lead not found');
      if (lead.archived_at) throw new BadRequestException('The lead is archived');
      if (dto.userId) {
        if (!this.seesAll(actor) && dto.userId !== actor.userId) throw new ForbiddenException('You can only schedule callbacks for yourself');
        if (!(await tx.query(`SELECT 1 FROM users WHERE tenant_id = :tenantId AND record_status = 1 AND id = :u`, { u: dto.userId })).length) throw new BadRequestException('Agent not found');
      }
      const id = await scheduleCallbackInTx(tx, actor.userId, { id: lead.id, assigned_user_id: dto.userId ?? lead.assigned_user_id }, when, dto.note?.trim() || null);
      await tx.execute(`UPDATE leads SET next_follow_up_at = :w WHERE tenant_id = :tenantId AND id = :l`, { w: when, l: lead.id });
      await tx.execute(`INSERT INTO lead_history (id, tenant_id, lead_id, kind, user_id, summary) VALUES (:id, :tenantId, :l, 'callback', :u, :s)`, { id: newId(), l: lead.id, u: actor.userId, s: `Callback set for ${when.toISOString()}`.slice(0, 500) });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'callback.created', entityType: 'callback', entityId: id }, ctx);
      return this.load(tx, actor, id);
    });
  }

  update(actor: AuthUser, id: string, dto: UpdateCallbackDto, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const cb = await this.load(tx, actor, id);
      if (cb.status !== 'pending') throw new BadRequestException('Only a waiting callback can be changed');
      if (dto.userId && !this.seesAll(actor) && dto.userId !== actor.userId) throw new ForbiddenException('You can only keep a callback for yourself');
      const sets: string[] = [];
      const p: Record<string, unknown> = { id };
      if (dto.scheduledAt !== undefined) {
        const when = new Date(dto.scheduledAt);
        if (when.getTime() <= Date.now()) throw new BadRequestException('Choose a time in the future');
        sets.push('scheduled_at = :w'); p.w = when;
        await tx.execute(`UPDATE leads SET next_follow_up_at = :w WHERE tenant_id = :tenantId AND id = :l`, { w: when, l: cb.leadId });
      }
      if (dto.note !== undefined) { sets.push('note = :n'); p.n = dto.note.trim() || null; }
      if (dto.userId !== undefined) { sets.push('user_id = :u'); p.u = dto.userId; }
      if (sets.length) await tx.execute(`UPDATE callbacks SET ${sets.join(', ')} WHERE tenant_id = :tenantId AND id = :id`, p);
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'callback.updated', entityType: 'callback', entityId: id }, ctx);
      return this.load(tx, actor, id);
    });
  }

  finish(actor: AuthUser, id: string, to: 'done' | 'cancelled', ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const cb = await this.load(tx, actor, id);
      if (cb.status !== 'pending') throw new BadRequestException('This callback is already closed');
      await tx.execute(`UPDATE callbacks SET status = :s, completed_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND id = :id`, { id, s: to });
      await tx.execute(`UPDATE leads SET next_follow_up_at = NULL WHERE tenant_id = :tenantId AND id = :l AND next_follow_up_at IS NOT NULL`, { l: cb.leadId });
      await tx.execute(`INSERT INTO lead_history (id, tenant_id, lead_id, kind, user_id, summary) VALUES (:id, :tenantId, :l, 'callback', :u, :s)`, { id: newId(), l: cb.leadId, u: actor.userId, s: to === 'done' ? 'Callback done' : 'Callback cancelled' });
      await this.audit.log(tx, { actorUserId: actor.userId, action: `callback.${to}`, entityType: 'callback', entityId: id }, ctx);
      return this.load(tx, actor, id);
    });
  }

  private async load(tx: SqlRunner, actor: AuthUser, id: string): Promise<CallbackView> {
    const [row] = await tx.query(`${SQL} AND b.id = :id`, { id });
    if (!row || (!this.seesAll(actor) && row.user_id !== actor.userId)) throw new NotFoundException('Callback not found');
    return toView(row, await numberMasker(tx, actor));
  }
}

@ApiTags('callbacks')
@ApiBearerAuth()
@Controller({ path: 'callbacks', version: '1' })
export class CallbacksController {
  constructor(private readonly svc: CallbacksService, private readonly hooks: IntegrationsService) {}

  @Get() @RequirePermissions('contacts:read')
  list(@CurrentUser() u: AuthUser, @Query() q: CallbackQuery) { return this.svc.list(u, q); }

  @Post() @RequirePermissions('contacts:read')
  async create(@CurrentUser() u: AuthUser, @Body() dto: CreateCallbackDto, @ReqContext() ctx: RequestContext) {
    const v = await this.svc.create(u, dto, ctx);
    this.hooks.emit(u.tenantId, 'callback.created', { callbackId: v.id, leadId: v.leadId, scheduledAt: v.scheduledAt });
    return v;
  }

  @Patch(':id') @RequirePermissions('contacts:read')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCallbackDto, @ReqContext() ctx: RequestContext) { return this.svc.update(u, id, dto, ctx); }

  @Post(':id/done') @HttpCode(200) @RequirePermissions('contacts:read')
  done(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.finish(u, id, 'done', ctx); }

  @Post(':id/cancel') @HttpCode(200) @RequirePermissions('contacts:read')
  cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.finish(u, id, 'cancelled', ctx); }
}
