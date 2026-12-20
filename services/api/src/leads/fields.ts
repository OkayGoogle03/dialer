import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';
import { randomBytes } from 'node:crypto';
import type { LeadFieldView } from '@dialer/shared-types';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { Database, newId, Row, SqlRunner } from '../database/database';

const TYPES = ['text', 'number', 'date', 'choice'] as const;
const MAX_FIELDS = 20;

export class LeadFieldDto {
  @ApiProperty() @IsString() @Length(1, 60) label: string;
  @ApiPropertyOptional({ description: 'the label shown when the screen is in Hindi' }) @IsOptional() @IsString() @MaxLength(60) labelHi?: string;
  @ApiProperty({ enum: TYPES }) @IsIn([...TYPES]) type: (typeof TYPES)[number];
  @ApiPropertyOptional() @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) @MaxLength(30, { each: true }) choices?: string[];
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(1000) sortOrder?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
}

const view = (r: Row): LeadFieldView => {
  let choices: string[] = [];
  try { choices = JSON.parse(String(r.choices ?? '[]')); } catch { /* none */ }
  return { id: r.id, key: r.field_key, label: r.label, labelHi: r.label_hi ?? null, type: r.field_type, choices, sortOrder: Number(r.sort_order), active: !!r.active };
};

export async function loadFields(tx: SqlRunner): Promise<LeadFieldView[]> {
  return (await tx.query(`SELECT * FROM lead_fields WHERE tenant_id = :tenantId ORDER BY sort_order, created_at, id`)).map(view);
}

/** The stored values of a lead's own fields, whatever form the driver hands the column back in. */
export function customValues(raw: unknown): Record<string, string> {
  if (typeof raw === 'string') { try { return JSON.parse(raw) as Record<string, string>; } catch { return {}; } }
  return (raw as Record<string, string> | null) ?? {};
}

/** A value as it is kept, or why it cannot be. */
function checked(f: LeadFieldView, value: string): string {
  if (value.length > 500) throw new BadRequestException(`"${f.label}" is not valid`);
  if (f.type === 'number' && !Number.isFinite(Number(value))) throw new BadRequestException(`"${f.label}" must be a number`);
  if (f.type === 'date' && !(/^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toJSON()?.startsWith(value))) throw new BadRequestException(`"${f.label}" must be a date`);
  if (f.type === 'choice' && !f.choices.includes(value)) throw new BadRequestException(`"${f.label}" must be one of the listed choices`);
  return value;
}

/**
 * The same, for a value typed into a spreadsheet: a date may be written day first (05-01-2027 or 5/1/2027) or be a date cell,
 * and a choice may be typed in any capitals.
 */
export function fromFile(fields: LeadFieldView[], sent: Record<string, string>): string | null {
  const out: Record<string, string> = {};
  for (const f of fields) {
    let value = (sent[f.key] ?? '').replace(/^'(?=[=+\-@])/, '').trim();
    if (!value) continue;
    if (f.type === 'date') {
      const dayFirst = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(value);
      value = dayFirst ? `${dayFirst[3]}-${dayFirst[2].padStart(2, '0')}-${dayFirst[1].padStart(2, '0')}` : value.replace(/^(\d{4}-\d{2}-\d{2})T.*$/, '$1');
    }
    if (f.type === 'choice') value = f.choices.find((c) => c.toLowerCase() === value.toLowerCase()) ?? value;
    out[f.key] = checked(f, value);
  }
  return Object.keys(out).length ? JSON.stringify(out) : null;
}

/** The values to store: what the lead had, changed by what was sent. An empty value clears that field. */
export async function mergeValues(tx: SqlRunner, current: unknown, sent: Record<string, unknown>): Promise<string> {
  const fields = new Map((await loadFields(tx)).filter((f) => f.active).map((f) => [f.key, f]));
  const out = { ...customValues(current) };
  for (const [key, raw] of Object.entries(sent)) {
    const f = fields.get(key);
    if (!f) throw new BadRequestException('One of the extra fields does not exist any more. Reload and try again.');
    const value = typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim() : raw === null ? '' : undefined;
    if (value === undefined) throw new BadRequestException(`"${f.label}" is not valid`);
    if (!value) { delete out[key]; continue; }
    out[key] = checked(f, value);
  }
  return JSON.stringify(out);
}

@Injectable()
export class LeadFieldsService {
  constructor(private readonly db: Database, private readonly audit: AuditService) {}

  list(actor: AuthUser) {
    return this.db.withTenant(actor.tenantId, (tx) => loadFields(tx));
  }

  private values(dto: LeadFieldDto) {
    const label = dto.label.trim();
    if (!label) throw new BadRequestException('Give the field a name');
    const choices = [...new Set((dto.choices ?? []).map((c) => c.trim()).filter(Boolean))];
    if (dto.type === 'choice' && !choices.length) throw new BadRequestException('Write the choices, one or more');
    return { l: label, h: dto.labelHi?.trim() || null, ty: dto.type, c: dto.type === 'choice' ? JSON.stringify(choices) : null, o: dto.sortOrder ?? 0, a: dto.active === false ? 0 : 1 };
  }

  create(actor: AuthUser, dto: LeadFieldDto, ctx: RequestContext) {
    const v = this.values(dto);
    return this.db.withTenant(actor.tenantId, async (tx) => {
      if ((await loadFields(tx)).length >= MAX_FIELDS) throw new BadRequestException(`A company can have at most ${MAX_FIELDS} extra fields`);
      const id = newId();
      await tx.execute(`INSERT INTO lead_fields (id, tenant_id, field_key, label, label_hi, field_type, choices, sort_order, active) VALUES (:id, :tenantId, :k, :l, :h, :ty, :c, :o, :a)`, { id, k: `f_${randomBytes(6).toString('hex')}`, ...v });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'lead_field.created', entityType: 'lead_field', entityId: id }, ctx);
      return (await loadFields(tx)).find((f) => f.id === id)!;
    });
  }

  /** A field is never deleted, only switched off, so what was typed into it is kept. Its kind cannot change. */
  update(actor: AuthUser, id: string, dto: LeadFieldDto, ctx: RequestContext) {
    const v = this.values(dto);
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const found = (await loadFields(tx)).find((f) => f.id === id);
      if (!found) throw new NotFoundException('Field not found');
      if (found.type !== v.ty) throw new BadRequestException('The kind of a field cannot be changed. Switch it off and add another.');
      await tx.execute(`UPDATE lead_fields SET label = :l, label_hi = :h, choices = :c, sort_order = :o, active = :a WHERE tenant_id = :tenantId AND id = :id`, { id, l: v.l, h: v.h, c: v.c, o: v.o, a: v.a });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'lead_field.updated', entityType: 'lead_field', entityId: id }, ctx);
      return (await loadFields(tx)).find((f) => f.id === id)!;
    });
  }
}

@ApiTags('leads')
@ApiBearerAuth()
@Controller({ path: 'lead-fields', version: '1' })
export class LeadFieldsController {
  constructor(private readonly svc: LeadFieldsService) {}

  @Get() @RequirePermissions('contacts:read')
  list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }

  @Post() @RequirePermissions('tenant:manage')
  create(@CurrentUser() u: AuthUser, @Body() dto: LeadFieldDto, @ReqContext() ctx: RequestContext) { return this.svc.create(u, dto, ctx); }

  @Put(':id') @RequirePermissions('tenant:manage')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: LeadFieldDto, @ReqContext() ctx: RequestContext) { return this.svc.update(u, id, dto, ctx); }
}
