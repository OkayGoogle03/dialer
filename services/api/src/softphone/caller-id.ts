import { createHash } from 'node:crypto';
import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import type { CallerIdSettings } from '@dialer/shared-types';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { Database, newId, SqlRunner } from '../database/database';
import { dncKey } from '../leads/eligibility';

export const CALLER_ID_MODES = ['off', 'sticky', 'rotate'] as const;
export type CallerIdMode = (typeof CALLER_ID_MODES)[number];
const MAX_NUMBERS = 20;
const REMEMBER_DAYS = 180;

export class CallerIdModeDto { @ApiProperty({ enum: CALLER_ID_MODES }) @IsIn([...CALLER_ID_MODES]) mode: CallerIdMode }
export class CallerIdNumberDto {
  @ApiProperty() @IsString() @Length(1, 40) phone: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) label?: string;
}

/** Which of the numbers to use. Pure, so it can be tested: sticky keeps a customer on one number; rotate takes turns. */
export function chooseCallerId(mode: CallerIdMode, numbers: string[], dialed: string, lastUsed: string | null, turn: number): string | null {
  if (mode === 'off' || numbers.length === 0) return null;
  const sorted = [...numbers].sort();
  if (mode === 'rotate') return sorted[((turn % sorted.length) + sorted.length) % sorted.length];
  if (lastUsed && sorted.includes(lastUsed)) return lastUsed; // the number this customer was last shown, while it is still on the list
  return sorted[createHash('sha256').update(dialed).digest().readUInt32BE(0) % sorted.length];
}

/**
 * The number to show for a call about to be placed, or null when the company has not turned this on. It is only a request to the
 * call server: whether the server shows it to the customer depends on the server and the carrier behind it.
 */
export async function pickCallerId(tx: SqlRunner, dialed: string): Promise<string | null> {
  const [s] = await tx.query(`SELECT mode FROM caller_id_settings WHERE tenant_id = :tenantId`);
  const mode = (s?.mode ?? 'off') as CallerIdMode;
  if (mode === 'off') return null;
  const numbers = (await tx.query(`SELECT phone FROM caller_id_numbers WHERE tenant_id = :tenantId`)).map((r) => r.phone as string);
  if (!numbers.length) return null;
  let last: string | null = null;
  let turn = 0;
  if (mode === 'sticky') {
    const [r] = await tx.query(
      `SELECT JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.callerId')) AS cid FROM call_sessions
        WHERE tenant_id = :tenantId AND direction = 'outbound' AND to_number = :d AND started_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${REMEMBER_DAYS} DAY)
          AND JSON_EXTRACT(metadata, '$.callerId') IS NOT NULL ORDER BY started_at DESC LIMIT 1`, { d: dialed });
    last = (r?.cid as string | undefined) ?? null;
  } else {
    const [c] = await tx.query(`SELECT COUNT(*) AS n FROM call_sessions WHERE tenant_id = :tenantId AND direction = 'outbound' AND JSON_EXTRACT(metadata, '$.callerId') IS NOT NULL`);
    turn = Number(c.n);
  }
  return chooseCallerId(mode, numbers, dialed, last, turn);
}

/** What the softphone sends with the call. Only digits and a leading + go into it. */
export const callerIdUri = (callerId: string | null, host: string): string | null => (callerId && /^\+?\d{6,15}$/.test(callerId) ? `sip:${callerId}@${host}` : null);

@Injectable()
export class CallerIdService {
  constructor(private readonly db: Database, private readonly audit: AuditService) {}

  get(actor: AuthUser): Promise<CallerIdSettings> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [s] = await tx.query(`SELECT mode FROM caller_id_settings WHERE tenant_id = :tenantId`);
      const rows = await tx.query(`SELECT id, phone, label FROM caller_id_numbers WHERE tenant_id = :tenantId ORDER BY phone`);
      return { mode: ((s?.mode as CallerIdMode | undefined) ?? 'off'), numbers: rows.map((r) => ({ id: r.id as string, phone: r.phone as string, label: (r.label as string | null) ?? null })) };
    });
  }

  setMode(actor: AuthUser, mode: CallerIdMode, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      if (mode !== 'off') {
        const [c] = await tx.query(`SELECT COUNT(*) AS n FROM caller_id_numbers WHERE tenant_id = :tenantId`);
        if (!Number(c.n)) throw new BadRequestException('Add at least one number first');
      }
      await tx.execute(`INSERT INTO caller_id_settings (tenant_id, mode) VALUES (:tenantId, :m) ON DUPLICATE KEY UPDATE mode = VALUES(mode)`, { m: mode });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'caller_id.mode', entityType: 'tenant', entityId: actor.tenantId, metadata: { mode } }, ctx);
    }).then(() => this.get(actor));
  }

  addNumber(actor: AuthUser, dto: CallerIdNumberDto, ctx: RequestContext) {
    const phone = dncKey(dto.phone);
    if (!phone) throw new BadRequestException('Enter a valid number');
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [c] = await tx.query(`SELECT COUNT(*) AS n FROM caller_id_numbers WHERE tenant_id = :tenantId`);
      if (Number(c.n) >= MAX_NUMBERS) throw new BadRequestException(`A company can have ${MAX_NUMBERS} caller numbers at most`);
      try {
        await tx.execute(`INSERT INTO caller_id_numbers (id, tenant_id, phone, label) VALUES (:id, :tenantId, :p, :l)`, { id: newId(), p: phone, l: dto.label?.trim() || null });
      } catch (e) { throw (e as { code?: string }).code === 'ER_DUP_ENTRY' ? new ConflictException('That number is already on the list') : e; }
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'caller_id.number_added', entityType: 'tenant', entityId: actor.tenantId }, ctx);
    }).then(() => this.get(actor));
  }

  removeNumber(actor: AuthUser, id: string, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const r = await tx.execute(`DELETE FROM caller_id_numbers WHERE tenant_id = :tenantId AND id = :id`, { id });
      if (!r.affectedRows) throw new NotFoundException('Number not found');
      const [c] = await tx.query(`SELECT COUNT(*) AS n FROM caller_id_numbers WHERE tenant_id = :tenantId`);
      if (!Number(c.n)) await tx.execute(`UPDATE caller_id_settings SET mode = 'off' WHERE tenant_id = :tenantId`); // nothing left to show
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'caller_id.number_removed', entityType: 'tenant', entityId: actor.tenantId }, ctx);
    });
  }
}

@ApiTags('caller-id')
@ApiBearerAuth()
@Controller({ path: 'caller-id', version: '1' })
export class CallerIdController {
  constructor(private readonly svc: CallerIdService) {}

  @Get() @RequirePermissions('tenant:manage')
  get(@CurrentUser() u: AuthUser) { return this.svc.get(u); }

  @Put('mode') @RequirePermissions('tenant:manage')
  mode(@CurrentUser() u: AuthUser, @Body() dto: CallerIdModeDto, @ReqContext() ctx: RequestContext) { return this.svc.setMode(u, dto.mode, ctx); }

  @Post('numbers') @RequirePermissions('tenant:manage')
  add(@CurrentUser() u: AuthUser, @Body() dto: CallerIdNumberDto, @ReqContext() ctx: RequestContext) { return this.svc.addNumber(u, dto, ctx); }

  @Delete('numbers/:id') @HttpCode(204) @RequirePermissions('tenant:manage')
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.removeNumber(u, id, ctx); }
}
