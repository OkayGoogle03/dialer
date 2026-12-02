import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { LEAD_STATUSES, type DispositionView, type LeadStatus } from '@dialer/shared-types';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { Database, newId, Row, SqlRunner } from '../database/database';

/** The outcomes every tenant starts with. They can be renamed or switched off, but not deleted. */
export const DEFAULT_DISPOSITIONS: { code: string; name: string; leadStatus: LeadStatus; requiresCallback?: boolean }[] = [
  { code: 'interested', name: 'Interested', leadStatus: 'interested' },
  { code: 'not_interested', name: 'Not Interested', leadStatus: 'not_interested' },
  { code: 'callback', name: 'Callback', leadStatus: 'callback', requiresCallback: true },
  { code: 'no_answer', name: 'No Answer', leadStatus: 'no_answer' },
  { code: 'busy', name: 'Busy', leadStatus: 'pending' },
  { code: 'invalid_number', name: 'Invalid Number', leadStatus: 'invalid_number' },
  { code: 'wrong_number', name: 'Wrong Number', leadStatus: 'invalid_number' },
  { code: 'converted', name: 'Converted', leadStatus: 'converted' },
  { code: 'follow_up', name: 'Follow-up Required', leadStatus: 'callback', requiresCallback: true },
];

export class CreateDispositionDto {
  @ApiProperty() @IsString() @Matches(/^[a-z][a-z0-9_]{1,39}$/, { message: 'code must be lower case letters, digits and _ (2-40 characters)' }) code: string;
  @ApiProperty() @IsString() @Length(1, 100) name: string;
  @ApiProperty({ enum: LEAD_STATUSES }) @IsIn([...LEAD_STATUSES]) leadStatus: LeadStatus;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requiresCallback?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(10000) sortOrder?: number;
}

export class UpdateDispositionDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 100) name?: string;
  @ApiPropertyOptional({ enum: LEAD_STATUSES }) @IsOptional() @IsIn([...LEAD_STATUSES]) leadStatus?: LeadStatus;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requiresCallback?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(10000) sortOrder?: number;
}

const COLS = 'id, code, name, lead_status, requires_callback, is_system, active, sort_order';
const toView = (r: Row): DispositionView => ({
  id: r.id, code: r.code, name: r.name, leadStatus: r.lead_status, requiresCallback: !!r.requires_callback, isSystem: !!r.is_system, active: !!r.active, sortOrder: Number(r.sort_order),
});

@Injectable()
export class DispositionsService {
  constructor(private readonly db: Database, private readonly audit: AuditService) {}

  /** Adds any default outcome the tenant does not have yet (also after a default was deleted by hand). Safe to repeat. */
  async ensureDefaults(tx: SqlRunner) {
    const have = new Set((await tx.query(`SELECT code FROM dispositions WHERE tenant_id = :tenantId AND record_status = 1`)).map((r) => r.code as string));
    let order = 10;
    for (const d of DEFAULT_DISPOSITIONS) {
      if (!have.has(d.code)) {
        await tx.execute(`INSERT INTO dispositions (id, tenant_id, code, name, lead_status, requires_callback, is_system, sort_order) VALUES (:id, :tenantId, :c, :n, :s, :r, 1, :o) ON DUPLICATE KEY UPDATE code = code`, // two requests may add the defaults at the same moment
          { id: newId(), c: d.code, n: d.name, s: d.leadStatus, r: d.requiresCallback ? 1 : 0, o: order });
      }
      order += 10;
    }
  }

  /** Tenants get their defaults when they are created; this repairs one that lost them. It commits on its own so the read after it sees every row. */
  async ensure(tenantId: string) {
    await this.db.withTenant(tenantId, (tx) => this.ensureDefaults(tx));
  }

  async list(actor: AuthUser) {
    await this.ensure(actor.tenantId);
    return this.db.withTenant(actor.tenantId, async (tx) => (await tx.query(`SELECT ${COLS} FROM dispositions WHERE tenant_id = :tenantId AND record_status = 1 ORDER BY sort_order, name`)).map(toView));
  }

  create(actor: AuthUser, dto: CreateDispositionDto, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      await this.ensureDefaults(tx);
      if ((await tx.query(`SELECT 1 FROM dispositions WHERE tenant_id = :tenantId AND record_status = 1 AND code = :c`, { c: dto.code })).length) throw new ConflictException('A disposition with this code already exists');
      const id = newId();
      await tx.execute(`INSERT INTO dispositions (id, tenant_id, code, name, lead_status, requires_callback, sort_order) VALUES (:id, :tenantId, :c, :n, :s, :r, :o)`,
        { id, c: dto.code, n: dto.name.trim(), s: dto.leadStatus, r: dto.requiresCallback ? 1 : 0, o: dto.sortOrder ?? 100 });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'disposition.created', entityType: 'disposition', entityId: id, metadata: { code: dto.code } }, ctx);
      return this.load(tx, id);
    });
  }

  update(actor: AuthUser, id: string, dto: UpdateDispositionDto, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      await this.load(tx, id);
      const sets: string[] = [];
      const p: Record<string, unknown> = { id };
      if (dto.name !== undefined) { sets.push('name = :n'); p.n = dto.name.trim(); }
      if (dto.leadStatus !== undefined) { sets.push('lead_status = :s'); p.s = dto.leadStatus; }
      if (dto.requiresCallback !== undefined) { sets.push('requires_callback = :r'); p.r = dto.requiresCallback ? 1 : 0; }
      if (dto.active !== undefined) { sets.push('active = :a'); p.a = dto.active ? 1 : 0; }
      if (dto.sortOrder !== undefined) { sets.push('sort_order = :o'); p.o = dto.sortOrder; }
      if (sets.length) await tx.execute(`UPDATE dispositions SET ${sets.join(', ')} WHERE tenant_id = :tenantId AND id = :id`, p);
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'disposition.updated', entityType: 'disposition', entityId: id, metadata: { fields: Object.keys(dto) } }, ctx);
      return this.load(tx, id);
    });
  }

  remove(actor: AuthUser, id: string, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const d = await this.load(tx, id);
      if (d.isSystem) throw new BadRequestException('Built-in dispositions cannot be deleted. Switch them off instead.');
      await tx.execute(`DELETE FROM campaign_dispositions WHERE tenant_id = :tenantId AND disposition_id = :id`, { id });
      await tx.execute(`UPDATE dispositions SET deleted_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND id = :id`, { id });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'disposition.deleted', entityType: 'disposition', entityId: id }, ctx);
    });
  }

  async load(tx: SqlRunner, id: string) {
    const [row] = await tx.query(`SELECT ${COLS} FROM dispositions WHERE tenant_id = :tenantId AND record_status = 1 AND id = :id`, { id });
    if (!row) throw new NotFoundException('Disposition not found');
    return toView(row);
  }
}

@ApiTags('dispositions')
@ApiBearerAuth()
@Controller({ path: 'dispositions', version: '1' })
export class DispositionsController {
  constructor(private readonly svc: DispositionsService) {}

  @Get() @RequirePermissions('campaigns:read')
  list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }

  @Post() @RequirePermissions('campaigns:manage')
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateDispositionDto, @ReqContext() ctx: RequestContext) { return this.svc.create(u, dto, ctx); }

  @Patch(':id') @RequirePermissions('campaigns:manage')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDispositionDto, @ReqContext() ctx: RequestContext) { return this.svc.update(u, id, dto, ctx); }

  @Delete(':id') @HttpCode(204) @RequirePermissions('campaigns:manage')
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.remove(u, id, ctx); }
}
