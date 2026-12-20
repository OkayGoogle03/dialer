import { Masker, numberMasker } from './mask-numbers';
import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CONSENT_TYPES, type ConsentType, type ConsentView, type DncHistoryEntry, type DncImportResult, type DncPage, type DncView, type Eligibility } from '@dialer/shared-types';
import { IsIn, IsOptional, IsString, IsUUID, Length, MaxLength } from 'class-validator';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { Database, newId, Row, SqlRunner } from '../database/database';
import { dncKey, findBlock } from './eligibility';
import { IntegrationsService } from '../integrations/integrations';
import { csvCell, parseCsv } from './lead-file';

const MAX_DNC_ROWS = 20_000;
const MAX_DNC_FILE_BYTES = 5 * 1024 * 1024;

export class AddDncDto {
  @ApiProperty() @IsString() @Length(1, 40) phone: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) reason?: string;
}
export class CheckDto { @ApiProperty() @IsString() @Length(1, 40) phone: string }
export class ConsentDto {
  @ApiProperty() @IsString() @Length(1, 40) phone: string;
  @ApiProperty({ enum: CONSENT_TYPES }) @IsIn([...CONSENT_TYPES]) type: ConsentType;
  @ApiProperty({ enum: ['granted', 'withdrawn'] }) @IsIn(['granted', 'withdrawn']) status: 'granted' | 'withdrawn';
  @ApiProperty({ description: 'How the answer was given, e.g. web form, call, SMS reply' }) @IsString() @Length(1, 100) source: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) note?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() leadId?: string;
}
export interface DncQuery { q?: string; page?: string; pageSize?: string }

const iso = (d: Date) => d.toISOString();
const toView = (r: Row, mask?: Masker): DncView => ({ id: r.id, phone: mask ? mask(r.phone) ?? '' : r.phone, reason: r.reason, source: r.source, addedByName: r.user_name ?? null, createdAt: iso(r.created_at) });
const DNC_SQL = `SELECT d.*, u.display_name AS user_name FROM dnc_numbers d LEFT JOIN users u ON u.tenant_id = :tenantId AND u.id = d.added_by WHERE d.tenant_id = :tenantId AND d.record_status = 1`;

@Injectable()
export class DncService {
  constructor(private readonly db: Database, private readonly audit: AuditService) {}

  /** `phoneSearch` is false when numbers are hidden from this person. */
  private filter(f: DncQuery, phoneSearch = true) {
    const p: Record<string, unknown> = {};
    let sql = '';
    if (f.q?.trim()) { sql = phoneSearch ? ' AND (d.phone LIKE :q OR d.reason LIKE :q)' : ' AND d.reason LIKE :q'; p.q = `%${f.q.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`; }
    return { sql, p };
  }

  list(actor: AuthUser, f: DncQuery): Promise<DncPage> {
    const page = Math.max(1, Number(f.page) || 1);
    const pageSize = Math.min(250, Math.max(1, Number(f.pageSize) || 25));
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const mask = await numberMasker(tx, actor);
      const { sql, p } = this.filter(f, !mask.active);
      const [{ n }] = await tx.query(`SELECT COUNT(*) AS n FROM dnc_numbers d WHERE d.tenant_id = :tenantId AND d.record_status = 1${sql}`, p);
      const rows = await tx.query(`${DNC_SQL}${sql} ORDER BY d.created_at DESC, d.id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, p);
      return { items: rows.map((r) => toView(r, mask)), total: Number(n), page, pageSize };
    });
  }

  async exportCsv(actor: AuthUser, f: DncQuery) {
    let mask!: Masker;
    const rows = await this.db.withTenant(actor.tenantId, async (tx) => { mask = await numberMasker(tx, actor); const { sql, p } = this.filter(f, !mask.active); return tx.query(`${DNC_SQL}${sql} ORDER BY d.created_at DESC, d.id LIMIT 50000`, p); });
    const lines = ['Phone,Reason,Source,Added by,Added on', ...rows.map((r) => [mask(r.phone), csvCell(r.reason), r.source, csvCell(r.user_name), iso(r.created_at)].join(','))];
    return { csv: `\uFEFF${lines.join('\r\n')}\r\n`, filename: `dnc_${new Date().toISOString().slice(0, 10)}.csv` };
  }

  /** Adds one number. Returns false when it was already listed. Also tells the lead's history, so an agent opening the lead sees why it cannot be called. */
  async addInTx(tx: SqlRunner, actor: AuthUser, phone: string, reason: string | null, source: string): Promise<boolean> {
    if ((await tx.query(`SELECT 1 FROM dnc_numbers WHERE tenant_id = :tenantId AND record_status = 1 AND phone = :p`, { p: phone })).length) return false;
    await tx.execute(`INSERT INTO dnc_numbers (id, tenant_id, phone, reason, source, added_by) VALUES (:id, :tenantId, :p, :r, :s, :u)`, { id: newId(), p: phone, r: reason, s: source, u: actor.userId });
    await tx.execute(`INSERT INTO dnc_history (id, tenant_id, phone, action, user_id, detail) VALUES (:id, :tenantId, :p, 'added', :u, :d)`, { id: newId(), p: phone, u: actor.userId, d: (reason ?? source).slice(0, 300) });
    await tx.execute(
      `INSERT INTO lead_history (id, tenant_id, lead_id, kind, user_id, summary)
       SELECT UUID(), :tenantId, id, 'dnc', :u, 'Added to the Do Not Call list' FROM leads WHERE tenant_id = :tenantId AND record_status = 1 AND phone = :p`, { u: actor.userId, p: phone });
    return true;
  }

  add(actor: AuthUser, dto: AddDncDto, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const phone = dncKey(dto.phone);
      if (!phone) throw new BadRequestException('Enter a valid phone number');
      if (!(await this.addInTx(tx, actor, phone, dto.reason?.trim() || null, 'manual'))) throw new ConflictException(`${phone} is already on the list`);
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'dnc.added', entityType: 'dnc', metadata: { source: 'manual' } }, ctx);
      const [row] = await tx.query(`${DNC_SQL} AND d.phone = :p`, { p: phone });
      return toView(row);
    });
  }

  /** One number per line, or a CSV with a Phone column (and an optional Reason column). */
  async importFile(actor: AuthUser, file: Express.Multer.File, ctx: RequestContext): Promise<DncImportResult> {
    if (!/\.(csv|txt)$/i.test(file.originalname ?? '')) throw new BadRequestException('Only .csv and .txt files are supported.');
    const table = parseCsv(file.buffer.toString('utf8')).filter((r) => r.some((c) => c.trim() !== ''));
    if (!table.length) throw new BadRequestException('The file is empty.');
    const headed = !/\d/.test(table[0][0] ?? '') || table[0].some((c) => /^(phone|mobile|number|reason)/i.test(c.trim()));
    const head = headed ? table[0].map((c) => c.trim().toLowerCase()) : [];
    const pc = Math.max(0, head.findIndex((c) => /^(phone|mobile|number)/.test(c)));
    const rc = head.findIndex((c) => c === 'reason');
    const body = headed ? table.slice(1) : table;
    if (body.length > MAX_DNC_ROWS) throw new BadRequestException(`A file can have at most ${MAX_DNC_ROWS} numbers.`);
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const result: DncImportResult = { total: body.length, added: 0, duplicates: 0, invalid: 0, errors: [] };
      const note = (row: number, reason: string, kind: 'invalid' | 'duplicates') => { result[kind]++; if (result.errors.length < 100) result.errors.push({ row, reason }); };
      const seen = new Set<string>();
      const good: { row: number; phone: string; reason: string | null }[] = [];
      body.forEach((cells, i) => {
        const row = i + 1 + (headed ? 1 : 0);
        const phone = dncKey(cells[pc] ?? '');
        if (!phone) return note(row, 'Not a valid phone number', 'invalid');
        if (seen.has(phone)) return note(row, `${phone} is repeated in this file`, 'duplicates');
        seen.add(phone);
        good.push({ row, phone, reason: rc >= 0 ? (cells[rc] ?? '').trim().slice(0, 300) || null : null });
      });
      const have = new Set<string>();
      for (let i = 0; i < good.length; i += 500) {
        (await tx.query(`SELECT phone FROM dnc_numbers WHERE tenant_id = :tenantId AND record_status = 1 AND phone IN (:p)`, { p: good.slice(i, i + 500).map((g) => g.phone) })).forEach((r) => have.add(r.phone as string));
      }
      const fresh = good.filter((g) => { if (have.has(g.phone)) { note(g.row, `${g.phone} is already on the list`, 'duplicates'); return false; } return true; });
      for (let i = 0; i < fresh.length; i += 200) {
        const chunk = fresh.slice(i, i + 200);
        const p: Record<string, unknown> = { u: actor.userId };
        const values = chunk.map((g, k) => { p[`p${k}`] = g.phone; p[`r${k}`] = g.reason; return `(UUID(), :tenantId, :p${k}, :r${k}, 'import', :u)`; });
        await tx.execute(`INSERT INTO dnc_numbers (id, tenant_id, phone, reason, source, added_by) VALUES ${values.join(', ')}`, p);
        const hv = chunk.map((_, k) => `(UUID(), :tenantId, :p${k}, 'added', :u, 'Bulk import')`);
        await tx.execute(`INSERT INTO dnc_history (id, tenant_id, phone, action, user_id, detail) VALUES ${hv.join(', ')}`, p);
        await tx.execute(
          `INSERT INTO lead_history (id, tenant_id, lead_id, kind, user_id, summary)
           SELECT UUID(), :tenantId, id, 'dnc', :u, 'Added to the Do Not Call list' FROM leads WHERE tenant_id = :tenantId AND record_status = 1 AND phone IN (:phs)`, { u: actor.userId, phs: chunk.map((g) => g.phone) });
        result.added += chunk.length;
      }
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'dnc.imported', entityType: 'dnc', metadata: { added: result.added, duplicates: result.duplicates, invalid: result.invalid } }, ctx);
      return result;
    });
  }

  remove(actor: AuthUser, id: string, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [row] = await tx.query(`SELECT phone FROM dnc_numbers WHERE tenant_id = :tenantId AND record_status = 1 AND id = :id`, { id });
      if (!row) throw new NotFoundException('Number not found');
      await tx.execute(`UPDATE dnc_numbers SET deleted_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND id = :id`, { id });
      await tx.execute(`INSERT INTO dnc_history (id, tenant_id, phone, action, user_id, detail) VALUES (:id, :tenantId, :p, 'removed', :u, 'Removed from the list')`, { id: newId(), p: row.phone, u: actor.userId });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'dnc.removed', entityType: 'dnc', entityId: id }, ctx);
    });
  }

  check(actor: AuthUser, raw: string): Promise<Eligibility> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const key = dncKey(raw);
      if (!key) return { phone: null, callable: true, reasons: ['Not a customer number (too short or not a phone number), so it is not checked'] };
      const block = await findBlock(tx, key);
      return { phone: key, callable: !block, reasons: block ? [block.reason] : [] };
    });
  }

  history(actor: AuthUser, f: { phone?: string; page?: string; pageSize?: string }): Promise<{ items: DncHistoryEntry[]; total: number }> {
    const page = Math.max(1, Number(f.page) || 1);
    const size = Math.min(250, Math.max(1, Number(f.pageSize) || 50));
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const p: Record<string, unknown> = {};
      let sql = '';
      if (f.phone?.trim()) { const k = dncKey(f.phone); sql = ' AND h.phone = :p'; p.p = k ?? f.phone.trim(); }
      const [{ n }] = await tx.query(`SELECT COUNT(*) AS n FROM dnc_history h WHERE h.tenant_id = :tenantId${sql}`, p);
      const rows = await tx.query(
        `SELECT h.*, u.display_name AS user_name FROM dnc_history h LEFT JOIN users u ON u.tenant_id = :tenantId AND u.id = h.user_id
          WHERE h.tenant_id = :tenantId${sql} ORDER BY h.created_at DESC, h.id LIMIT ${size} OFFSET ${(page - 1) * size}`, p);
      return { total: Number(n), items: rows.map((r) => ({ id: r.id, phone: r.phone, action: r.action, userName: r.user_name ?? null, detail: r.detail, createdAt: iso(r.created_at) })) };
    });
  }

  // ---------------------------------------------------------------- consent ledger
  recordConsent(actor: AuthUser, dto: ConsentDto, ctx: RequestContext): Promise<ConsentView> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const phone = dncKey(dto.phone);
      if (!phone) throw new BadRequestException('Enter a valid phone number');
      if (dto.leadId && !(await tx.query(`SELECT 1 FROM leads WHERE tenant_id = :tenantId AND record_status = 1 AND id = :l`, { l: dto.leadId })).length) throw new BadRequestException('Lead not found');
      const id = newId();
      await tx.execute(`INSERT INTO consents (id, tenant_id, phone, type, status, source, note, lead_id, recorded_by) VALUES (:id, :tenantId, :p, :t, :s, :src, :n, :l, :u)`,
        { id, p: phone, t: dto.type, s: dto.status, src: dto.source.trim(), n: dto.note?.trim() || null, l: dto.leadId ?? null, u: actor.userId });
      // a customer who says "do not call me" is an opt-out: they go on the Do Not Call list at once
      if (dto.type === 'calling' && dto.status === 'withdrawn') await this.addInTx(tx, actor, phone, `Opt-out: ${dto.source.trim()}`.slice(0, 300), 'opt_out');
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'consent.recorded', entityType: 'consent', entityId: id, metadata: { type: dto.type, status: dto.status } }, ctx);
      const [row] = await tx.query(`SELECT c.*, u.display_name AS user_name FROM consents c LEFT JOIN users u ON u.tenant_id = :tenantId AND u.id = c.recorded_by WHERE c.tenant_id = :tenantId AND c.id = :id`, { id });
      return this.consentView(row, await numberMasker(tx, actor));
    });
  }

  listConsents(actor: AuthUser, f: { phone?: string; page?: string; pageSize?: string }): Promise<{ items: ConsentView[]; total: number }> {
    const page = Math.max(1, Number(f.page) || 1);
    const size = Math.min(250, Math.max(1, Number(f.pageSize) || 50));
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const p: Record<string, unknown> = {};
      let sql = '';
      if (f.phone?.trim()) { sql = ' AND c.phone = :p'; p.p = dncKey(f.phone) ?? f.phone.trim(); }
      const [{ n }] = await tx.query(`SELECT COUNT(*) AS n FROM consents c WHERE c.tenant_id = :tenantId${sql}`, p);
      const rows = await tx.query(
        `SELECT c.*, u.display_name AS user_name FROM consents c LEFT JOIN users u ON u.tenant_id = :tenantId AND u.id = c.recorded_by
          WHERE c.tenant_id = :tenantId${sql} ORDER BY c.created_at DESC, c.id LIMIT ${size} OFFSET ${(page - 1) * size}`, p);
      const mask = await numberMasker(tx, actor);
      return { total: Number(n), items: rows.map((r) => this.consentView(r, mask)) };
    });
  }

  private consentView = (r: Row, mask?: Masker): ConsentView => ({ id: r.id, phone: mask ? mask(r.phone) ?? '' : r.phone, type: r.type, status: r.status, source: r.source, note: r.note, recordedByName: r.user_name ?? null, createdAt: iso(r.created_at) });
}

@ApiTags('dnc')
@ApiBearerAuth()
@Controller({ path: 'dnc', version: '1' })
export class DncController {
  constructor(private readonly svc: DncService, private readonly hooks: IntegrationsService) {}

  @Get() @RequirePermissions('contacts:read')
  list(@CurrentUser() u: AuthUser, @Query() q: DncQuery) { return this.svc.list(u, q); }

  @Get('export') @RequirePermissions('contacts:manage')
  async export(@CurrentUser() u: AuthUser, @Query() q: DncQuery, @Res({ passthrough: true }) res: Response) {
    const { csv, filename } = await this.svc.exportCsv(u, q);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store' });
    return new StreamableFile(Buffer.from(csv, 'utf8'));
  }

  @Get('history') @RequirePermissions('contacts:read')
  history(@CurrentUser() u: AuthUser, @Query() q: { phone?: string; page?: string; pageSize?: string }) { return this.svc.history(u, q); }

  @Post('check') @HttpCode(200) @RequirePermissions('contacts:read')
  check(@CurrentUser() u: AuthUser, @Body() dto: CheckDto) { return this.svc.check(u, dto.phone); }

  @Post() @RequirePermissions('contacts:manage')
  async add(@CurrentUser() u: AuthUser, @Body() dto: AddDncDto, @ReqContext() ctx: RequestContext) {
    const v = await this.svc.add(u, dto, ctx);
    this.hooks.emit(u.tenantId, 'dnc.added', { phone: v.phone, source: v.source });
    return v;
  }

  @Post('import') @HttpCode(200) @RequirePermissions('contacts:manage') @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_DNC_FILE_BYTES, files: 1, fields: 2, parts: 4 } }))
  import(@CurrentUser() u: AuthUser, @UploadedFile() file: Express.Multer.File | undefined, @ReqContext() ctx: RequestContext) {
    if (!file) throw new BadRequestException('Attach the file in the "file" form field (.csv or .txt).');
    return this.svc.importFile(u, file, ctx);
  }

  @Delete(':id') @HttpCode(204) @RequirePermissions('contacts:manage')
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.remove(u, id, ctx); }
}

@ApiTags('consents')
@ApiBearerAuth()
@Controller({ path: 'consents', version: '1' })
export class ConsentsController {
  constructor(private readonly svc: DncService) {}

  @Get() @RequirePermissions('contacts:read')
  list(@CurrentUser() u: AuthUser, @Query() q: { phone?: string; page?: string; pageSize?: string }) { return this.svc.listConsents(u, q); }

  @Post() @RequirePermissions('contacts:read')
  record(@CurrentUser() u: AuthUser, @Body() dto: ConsentDto, @ReqContext() ctx: RequestContext) { return this.svc.recordConsent(u, dto, ctx); }
}
