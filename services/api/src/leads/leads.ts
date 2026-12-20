import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { LEAD_STATUSES, type LeadDetail, type LeadImportResult, type LeadPage, type LeadStatus, type LeadView, type ChatCustomer } from '@dialer/shared-types';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsEmail, IsIn, IsOptional, IsString, IsUUID, Length, MaxLength, ValidateIf, IsObject } from 'class-validator';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { Database, newId, Row, SqlRunner } from '../database/database';
import { scheduleCallbackInTx } from './callbacks';
import { countAttempt } from './dialing-rules';
import { Masker, numberMasker } from './mask-numbers';
import { DispositionsService } from './dispositions';
import { IntegrationsService } from '../integrations/integrations';
import { csvCell, LeadFileError, LeadRow, MAX_LEAD_FILE_BYTES, readLeadFile } from './lead-file';
import { normalizeMobile } from './phone';
import { customerView } from './customer-view';
import { customValues, fromFile, loadFields, mergeValues } from './fields';
import { Outgoing, runWorkflowRules, WorkflowRulesService } from './workflow-rules';

const XLSX_CSV_NOTE = 'Columns: Name, Phone (required); Email, Company, Source, Remarks (optional). .xlsx or .csv, up to 5000 rows.';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class CreateLeadDto {
  @ApiProperty() @IsString() @Length(1, 200) name: string;
  @ApiProperty() @IsString() @Length(1, 40) phone: string;
  @ApiPropertyOptional() @IsOptional() @IsEmail() email?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) company?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) source?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) remarks?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() campaignId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() assignedUserId?: string;
  @ApiPropertyOptional({ description: 'the company\'s own fields, by key' }) @IsOptional() @IsObject() customValues?: Record<string, unknown>;
}

export class UpdateLeadDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 200) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 40) phone?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null && v !== '') @IsEmail() email?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(200) company?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(100) source?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(1000) remarks?: string | null;
  @ApiPropertyOptional({ enum: LEAD_STATUSES }) @IsOptional() @IsIn([...LEAD_STATUSES]) status?: LeadStatus;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() campaignId?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() assignedUserId?: string | null;
  @ApiPropertyOptional({ description: 'the company\'s own fields, by key' }) @IsOptional() @IsObject() customValues?: Record<string, unknown>;
}

export const MAX_EXTRA_NUMBERS = 4;
export class LeadNumberDto {
  @ApiProperty() @IsString() @Length(1, 40) phone: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) label?: string;
}

export class NoteDto { @ApiProperty() @IsString() @Length(1, 500) text: string }

export class LeadDispositionDto {
  @ApiProperty() @IsUUID() dispositionId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) remarks?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() nextFollowUpAt?: string;
}

export class AllocateDto {
  @ApiProperty({ isArray: true, type: String }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsUUID('all', { each: true }) leadIds: string[];
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() campaignId?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() userId?: string | null;
}

export interface LeadFilter { q?: string; status?: string; campaignId?: string; assignedUserId?: string; archived?: string; page?: string; pageSize?: string }

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const toView = (r: Row, mask?: Masker): LeadView => ({
  id: r.id, name: r.name, phone: mask ? mask(r.phone) ?? '' : r.phone, email: r.email, company: r.company, source: r.source, status: r.status, campaignId: r.campaign_id, campaignName: r.campaign_name ?? null,
  assignedUserId: r.assigned_user_id, assignedUserName: r.user_name ?? null, remarks: r.remarks, nextFollowUpAt: iso(r.next_follow_up_at), customValues: customValues(r.custom_values), archivedAt: iso(r.archived_at), createdAt: r.created_at.toISOString(),
});

const LEAD_SQL = `
  SELECT l.*, c.name AS campaign_name, u.display_name AS user_name
    FROM leads l
    LEFT JOIN campaigns c ON c.tenant_id = :tenantId AND c.id = l.campaign_id
    LEFT JOIN users u ON u.tenant_id = :tenantId AND u.id = l.assigned_user_id
   WHERE l.tenant_id = :tenantId AND l.record_status = 1`;

const dupe = (e: unknown) => (e as { code?: string }).code === 'ER_DUP_ENTRY';
const clean = (s: string | null | undefined) => (s === undefined || s === null ? null : s.trim() || null);

@Injectable()
export class LeadsService {
  constructor(private readonly db: Database, private readonly audit: AuditService, private readonly dispositions: DispositionsService, private readonly rules: WorkflowRulesService) {}

  /** People without contacts:manage (agents) only ever see and touch the leads given to them. */
  private seesAll = (a: AuthUser) => a.permissions.has('contacts:manage');

  /** `phoneSearch` is false when numbers are hidden: searching by digits would give them away one guess at a time. */
  private where(actor: AuthUser, f: LeadFilter, phoneSearch = true) {
    const p: Record<string, unknown> = {};
    let sql = '';
    if (!this.seesAll(actor)) { sql += ' AND l.assigned_user_id = :me'; p.me = actor.userId; }
    if (f.q?.trim()) { sql += phoneSearch ? ' AND (l.name LIKE :q OR l.phone LIKE :q OR l.email LIKE :q OR l.company LIKE :q)' : ' AND (l.name LIKE :q OR l.email LIKE :q OR l.company LIKE :q)'; p.q = `%${f.q.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`; }
    if (f.status) {
      if (!(LEAD_STATUSES as readonly string[]).includes(f.status)) throw new BadRequestException('Unknown status');
      sql += ' AND l.status = :status'; p.status = f.status;
    }
    if (f.campaignId) { sql += ' AND l.campaign_id = :cid'; p.cid = f.campaignId; }
    if (f.assignedUserId === 'none') sql += ' AND l.assigned_user_id IS NULL';
    else if (f.assignedUserId) { sql += ' AND l.assigned_user_id = :uid'; p.uid = f.assignedUserId; }
    if (f.archived === 'yes') sql += ' AND l.archived_at IS NOT NULL';
    else if (f.archived !== 'all') sql += ' AND l.archived_at IS NULL';
    return { sql, p };
  }

  list(actor: AuthUser, f: LeadFilter): Promise<LeadPage> {
    const page = Math.max(1, Number(f.page) || 1);
    const pageSize = Math.min(250, Math.max(1, Number(f.pageSize) || 25));
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const mask = await numberMasker(tx, actor);
      const { sql, p } = this.where(actor, f, !mask.active);
      const [{ n }] = await tx.query(`SELECT COUNT(*) AS n FROM leads l WHERE l.tenant_id = :tenantId AND l.record_status = 1${sql}`, p);
      const rows = await tx.query(`${LEAD_SQL}${sql} ORDER BY l.created_at DESC, l.id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, p);
      return { items: rows.map((r) => toView(r, mask)), total: Number(n), page, pageSize };
    });
  }

  async exportCsv(actor: AuthUser, f: LeadFilter): Promise<{ csv: string; filename: string }> {
    let mask!: Masker;
    let extra: Awaited<ReturnType<typeof loadFields>> = [];
    const rows = await this.db.withTenant(actor.tenantId, async (tx) => {
      mask = await numberMasker(tx, actor);
      extra = (await loadFields(tx)).filter((f) => f.active);
      const { sql, p } = this.where(actor, f, !mask.active);
      return tx.query(`${LEAD_SQL}${sql} ORDER BY l.created_at DESC, l.id LIMIT 20000`, p);
    });
    const head = ['Name', 'Phone', 'Email', 'Company', 'Source', 'Status', 'Campaign', 'Agent', 'Remarks', 'Created', ...extra.map((f) => csvCell(f.label))];
    const lines = [head.join(',')];
    for (const r of rows) {
      lines.push([csvCell(r.name), mask(r.phone), csvCell(r.email), csvCell(r.company), csvCell(r.source), r.status, csvCell(r.campaign_name), csvCell(r.user_name), csvCell(r.remarks), r.created_at.toISOString(), ...extra.map((f) => csvCell(customValues(r.custom_values)[f.key] ?? ''))].join(','));
    }
    return { csv: `\uFEFF${lines.join('\r\n')}\r\n`, filename: `leads_${new Date().toISOString().slice(0, 10)}.csv` };
  }

  get(actor: AuthUser, id: string): Promise<LeadDetail> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const lead = await this.load(tx, actor, id);
      const history = await tx.query(
        `SELECT h.id, h.kind, h.summary, h.created_at, u.display_name AS user_name FROM lead_history h
           LEFT JOIN users u ON u.tenant_id = :tenantId AND u.id = h.user_id
          WHERE h.tenant_id = :tenantId AND h.lead_id = :id ORDER BY h.created_at, h.id`, { id });
      return { ...toView(lead, await numberMasker(tx, actor)), history: history.map((h) => ({ id: h.id, kind: h.kind, userName: h.user_name, summary: h.summary, createdAt: h.created_at.toISOString() })) };
    });
  }

  create(actor: AuthUser, dto: CreateLeadDto, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const phone = normalizeMobile(dto.phone);
      if (!phone) throw new BadRequestException('Enter a valid mobile number');
      await this.assertLinks(tx, dto.campaignId, dto.assignedUserId);
      if (await this.isExtra(tx, phone)) throw new ConflictException(`A lead with the number ${phone} already exists`);
      const id = newId();
      const extra = dto.customValues ? await mergeValues(tx, null, dto.customValues) : null;
      try {
        await tx.execute(
          `INSERT INTO leads (id, tenant_id, name, phone, email, company, source, status, campaign_id, assigned_user_id, remarks, created_by, custom_values)
           VALUES (:id, :tenantId, :n, :p, :e, :c, :s, :st, :cid, :uid, :r, :by, :x)`,
          { x: extra, id, n: dto.name.trim(), p: phone, e: clean(dto.email), c: clean(dto.company), s: clean(dto.source), st: dto.assignedUserId ? 'assigned' : 'new', cid: dto.campaignId ?? null, uid: dto.assignedUserId ?? null, r: clean(dto.remarks), by: actor.userId });
      } catch (e) { throw dupe(e) ? new ConflictException(`A lead with the number ${phone} already exists`) : e; }
      await this.note(tx, id, 'created', actor.userId, 'Lead created');
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'lead.created', entityType: 'lead', entityId: id }, ctx);
      return toView(await this.load(tx, actor, id), await numberMasker(tx, actor));
    });
  }

  update(actor: AuthUser, id: string, dto: UpdateLeadDto, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const now = await this.load(tx, actor, id, true);
      if (!this.seesAll(actor) && (dto.assignedUserId !== undefined || dto.campaignId !== undefined)) throw new ForbiddenException('You cannot move a lead to another agent or campaign');
      await this.assertLinks(tx, dto.campaignId ?? undefined, dto.assignedUserId ?? undefined);
      const sets: string[] = [];
      const p: Record<string, unknown> = { id };
      const changes: string[] = [];
      const put = (col: string, key: string, v: unknown) => { sets.push(`${col} = :${key}`); p[key] = v; };
      if (dto.name !== undefined && dto.name.trim() !== now.name) { put('name', 'n', dto.name.trim()); changes.push('name'); }
      if (dto.phone !== undefined) {
        const phone = normalizeMobile(dto.phone);
        if (!phone) throw new BadRequestException('Enter a valid mobile number');
        if (phone !== now.phone) {
          if (await this.isExtra(tx, phone)) throw new ConflictException('Another lead already has this number');
          put('phone', 'p', phone); changes.push('phone');
        }
      }
      if (dto.email !== undefined) { put('email', 'e', clean(dto.email)); changes.push('email'); }
      if (dto.company !== undefined) { put('company', 'c', clean(dto.company)); changes.push('company'); }
      if (dto.source !== undefined) { put('source', 's', clean(dto.source)); changes.push('source'); }
      if (dto.remarks !== undefined) { put('remarks', 'r', clean(dto.remarks)); changes.push('remarks'); }
      if (dto.customValues) { put('custom_values', 'x', await mergeValues(tx, now.custom_values, dto.customValues)); changes.push('extra fields'); }
      if (dto.campaignId !== undefined && dto.campaignId !== now.campaign_id) { put('campaign_id', 'cid', dto.campaignId); await this.note(tx, id, 'campaign', actor.userId, dto.campaignId ? 'Moved to another campaign' : 'Removed from its campaign'); }
      if (dto.assignedUserId !== undefined && dto.assignedUserId !== now.assigned_user_id) {
        put('assigned_user_id', 'uid', dto.assignedUserId);
        if (dto.assignedUserId && now.status === 'new' && dto.status === undefined) put('status', 'st', 'assigned');
        await this.note(tx, id, 'assigned', actor.userId, dto.assignedUserId ? 'Given to an agent' : 'Taken back from the agent');
      }
      if (dto.status !== undefined && dto.status !== now.status) { put('status', 'st', dto.status); await this.note(tx, id, 'status', actor.userId, `Status changed from ${now.status} to ${dto.status}`); }
      try { if (sets.length) await tx.execute(`UPDATE leads SET ${sets.join(', ')} WHERE tenant_id = :tenantId AND id = :id`, p); } catch (e) { throw dupe(e) ? new ConflictException('Another lead already has this number') : e; }
      if (changes.length) await this.note(tx, id, 'updated', actor.userId, `Changed: ${changes.join(', ')}`);
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'lead.updated', entityType: 'lead', entityId: id, metadata: { fields: Object.keys(dto) } }, ctx);
      return toView(await this.load(tx, actor, id), await numberMasker(tx, actor));
    });
  }

  addNote(actor: AuthUser, id: string, text: string) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      await this.load(tx, actor, id, true);
      await this.note(tx, id, 'note', actor.userId, text.trim());
    });
  }

  /** What the agent chose after a call: the lead moves to the status the disposition stands for, and it is written to the history. */
  async applyDisposition(actor: AuthUser, id: string, dto: LeadDispositionDto, ctx: RequestContext) {
    const outbox: Outgoing[] = [];
    const saved = await this.db.withTenant(actor.tenantId, async (tx) => {
      outbox.length = 0;
      const lead = await this.load(tx, actor, id, true);
      const d = await this.dispositions.load(tx, dto.dispositionId);
      if (!d.active) throw new BadRequestException('This disposition is switched off');
      if (lead.campaign_id) {
        const allowed = await tx.query(`SELECT disposition_id FROM campaign_dispositions WHERE tenant_id = :tenantId AND campaign_id = :cid`, { cid: lead.campaign_id });
        if (allowed.length && !allowed.some((a) => a.disposition_id === d.id)) throw new BadRequestException('This disposition is not used in the lead\'s campaign');
      }
      if (d.requiresCallback && !dto.nextFollowUpAt) throw new BadRequestException('Choose the time to call back');
      if (dto.nextFollowUpAt && new Date(dto.nextFollowUpAt) <= new Date()) throw new BadRequestException('The callback time must be in the future');
      await tx.execute(`UPDATE leads SET status = :s, next_follow_up_at = :f, remarks = COALESCE(:r, remarks) WHERE tenant_id = :tenantId AND id = :id`,
        { id, s: d.leadStatus, f: dto.nextFollowUpAt ? new Date(dto.nextFollowUpAt) : null, r: clean(dto.remarks) });
      await countAttempt(tx, id);
      if (dto.nextFollowUpAt) await scheduleCallbackInTx(tx, actor.userId, { id, assigned_user_id: lead.assigned_user_id }, new Date(dto.nextFollowUpAt), clean(dto.remarks)?.slice(0, 300) ?? null);
      await this.note(tx, id, 'disposition', actor.userId, `${d.name}${dto.remarks?.trim() ? `: ${dto.remarks.trim()}` : ''}`, { dispositionId: d.id, campaignId: lead.campaign_id });
      await runWorkflowRules(tx, actor, { id, assigned_user_id: lead.assigned_user_id, phone: lead.phone, email: lead.email }, d.id, !!dto.nextFollowUpAt, outbox);
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'lead.disposition', entityType: 'lead', entityId: id, metadata: { code: d.code } }, ctx);
      return toView(await this.load(tx, actor, id), await numberMasker(tx, actor));
    });
    await this.rules.send(actor.tenantId, outbox);
    return saved;
  }

  setArchived(actor: AuthUser, id: string, archived: boolean, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const lead = await this.load(tx, actor, id);
      if (archived && lead.archived_at) throw new BadRequestException('The lead is already archived');
      if (!archived && !lead.archived_at) throw new BadRequestException('The lead is not archived');
      await tx.execute(`UPDATE leads SET archived_at = ${archived ? 'UTC_TIMESTAMP(3)' : 'NULL'} WHERE tenant_id = :tenantId AND id = :id`, { id });
      await this.note(tx, id, archived ? 'archived' : 'restored', actor.userId, archived ? 'Archived' : 'Restored from the archive');
      await this.audit.log(tx, { actorUserId: actor.userId, action: archived ? 'lead.archived' : 'lead.restored', entityType: 'lead', entityId: id }, ctx);
      return toView(await this.load(tx, actor, id), await numberMasker(tx, actor));
    });
  }

  /** Retention rule: a lead is archived first. Only an archived lead can be deleted, and then it is soft-deleted (the number can be used again). */
  remove(actor: AuthUser, id: string, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const lead = await this.load(tx, actor, id);
      if (!lead.archived_at) throw new BadRequestException('Archive the lead first. Only archived leads can be deleted.');
      await tx.execute(`UPDATE leads SET deleted_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND id = :id`, { id });
      await tx.execute(`DELETE FROM lead_numbers WHERE tenant_id = :tenantId AND lead_id = :id`, { id });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'lead.deleted', entityType: 'lead', entityId: id }, ctx);
    });
  }

  /** Gives many leads to a campaign and/or an agent in one step. Archived leads are skipped. */
  allocate(actor: AuthUser, dto: AllocateDto, ctx: RequestContext) {
    if (dto.campaignId === undefined && dto.userId === undefined) throw new BadRequestException('Choose a campaign, an agent, or both');
    return this.db.withTenant(actor.tenantId, async (tx) => {
      await this.assertLinks(tx, dto.campaignId ?? undefined, dto.userId ?? undefined);
      const ids = [...new Set(dto.leadIds)];
      const found = await tx.query(`SELECT id, status FROM leads WHERE tenant_id = :tenantId AND record_status = 1 AND archived_at IS NULL AND id IN (:ids)`, { ids });
      for (const lead of found) {
        const sets: string[] = [];
        const p: Record<string, unknown> = { id: lead.id };
        if (dto.campaignId !== undefined) { sets.push('campaign_id = :cid'); p.cid = dto.campaignId; }
        if (dto.userId !== undefined) {
          sets.push('assigned_user_id = :uid'); p.uid = dto.userId;
          if (dto.userId && lead.status === 'new') sets.push("status = 'assigned'");
        }
        await tx.execute(`UPDATE leads SET ${sets.join(', ')} WHERE tenant_id = :tenantId AND id = :id`, p);
        await this.note(tx, lead.id, 'assigned', actor.userId, [dto.campaignId !== undefined ? (dto.campaignId ? 'Added to a campaign' : 'Removed from its campaign') : '', dto.userId !== undefined ? (dto.userId ? 'Given to an agent' : 'Taken back from the agent') : ''].filter(Boolean).join('; '));
      }
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'lead.allocated', entityType: 'lead', metadata: { count: found.length, requested: ids.length } }, ctx);
      return { updated: found.length, skipped: ids.length - found.length };
    });
  }

  /** CSV / Excel import. Bad rows and repeated numbers are reported, the rest are saved; nothing is half-saved when something fails. */
  async importFile(actor: AuthUser, file: Express.Multer.File, campaignId: string | undefined, ctx: RequestContext): Promise<LeadImportResult> {
    let rows: LeadRow[];
    const fields = (await this.db.withTenant(actor.tenantId, (tx) => loadFields(tx))).filter((f) => f.active);
    try { rows = await readLeadFile(file.originalname ?? '', file.buffer, fields); } catch (e) { if (e instanceof LeadFileError) throw new BadRequestException(e.message); throw e; }
    return this.db.withTenant(actor.tenantId, async (tx) => {
      await this.assertLinks(tx, campaignId, undefined);
      const result: LeadImportResult = { total: rows.length, created: 0, duplicates: 0, invalid: 0, errors: [] };
      const fail = (row: number, reason: string, kind: 'invalid' | 'duplicates') => { result[kind]++; if (result.errors.length < 100) result.errors.push({ row, reason }); };
      const seen = new Set<string>();
      const good: { row: LeadRow; phone: string; extra: string | null }[] = [];
      for (const r of rows) {
        if (!r.name?.trim()) { fail(r.row, 'The name is missing', 'invalid'); continue; }
        const phone = normalizeMobile(r.phone ?? '');
        if (!phone) { fail(r.row, 'Not a valid mobile number', 'invalid'); continue; }
        if (r.email && !EMAIL_RE.test(r.email)) { fail(r.row, 'The email address is not valid', 'invalid'); continue; }
        if (seen.has(phone)) { fail(r.row, `${phone} is repeated in this file`, 'duplicates'); continue; }
        let extra: string | null;
        try { extra = fromFile(fields, r.extra ?? {}); } catch (e) { if (e instanceof BadRequestException) { fail(r.row, e.message, 'invalid'); continue; } throw e; }
        seen.add(phone);
        good.push({ row: r, phone, extra });
      }
      const existing = new Set<string>();
      for (let i = 0; i < good.length; i += 500) {
        const found = await tx.query(`SELECT phone FROM leads WHERE tenant_id = :tenantId AND record_status = 1 AND phone IN (:p)`, { p: good.slice(i, i + 500).map((g) => g.phone) });
        found.forEach((f) => existing.add(f.phone as string));
        for (const f of await tx.query(`SELECT phone FROM lead_numbers WHERE tenant_id = :tenantId AND phone IN (:p)`, { p: good.slice(i, i + 500).map((g) => g.phone) })) existing.add(f.phone as string);
      }
      const fresh = good.filter((g) => { if (existing.has(g.phone)) { fail(g.row.row, `${g.phone} already exists`, 'duplicates'); return false; } return true; });
      for (const g of fresh) {
        const id = newId();
        try {
          await tx.execute(
            `INSERT INTO leads (id, tenant_id, name, phone, email, company, source, status, campaign_id, remarks, created_by, custom_values)
             VALUES (:id, :tenantId, :n, :p, :e, :c, :s, 'new', :cid, :r, :by, :x)`,
            { x: g.extra, id, n: g.row.name!.trim().slice(0, 200), p: g.phone, e: clean(g.row.email), c: clean(g.row.company)?.slice(0, 200) ?? null, s: clean(g.row.source)?.slice(0, 100) ?? null, cid: campaignId ?? null, r: clean(g.row.remarks)?.slice(0, 1000) ?? null, by: actor.userId });
        } catch (e) { if (dupe(e)) { fail(g.row.row, `${g.phone} already exists`, 'duplicates'); continue; } throw e; }
        await this.note(tx, id, 'imported', actor.userId, `Imported from ${(file.originalname ?? 'a file').slice(0, 100)}`);
        result.created++;
      }
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'lead.imported', entityType: 'lead', metadata: { file: (file.originalname ?? '').slice(0, 100), created: result.created, duplicates: result.duplicates, invalid: result.invalid } }, ctx);
      return result;
    });
  }

  private note(tx: SqlRunner, leadId: string, kind: string, userId: string, summary: string, ref: { dispositionId?: string; campaignId?: string | null } = {}) {
    return tx.execute(`INSERT INTO lead_history (id, tenant_id, lead_id, kind, user_id, summary, disposition_id, campaign_id) VALUES (:id, :tenantId, :l, :k, :u, :s, :d, :c)`,
      { id: newId(), l: leadId, k: kind, u: userId, s: summary.slice(0, 500), d: ref.dispositionId ?? null, c: ref.campaignId ?? null });
  }

  /** Loads a lead the person is allowed to see. forWrite also refuses archived leads. */
  private async isExtra(tx: SqlRunner, phone: string): Promise<boolean> {
    return (await tx.query(`SELECT 1 FROM lead_numbers WHERE tenant_id = :tenantId AND phone = :p`, { p: phone })).length > 0;
  }

  /** The other numbers of a lead, in the order they are tried after the main one. */
  numbers(actor: AuthUser, id: string) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      await this.load(tx, actor, id);
      const mask = await numberMasker(tx, actor);
      const rows = await tx.query(`SELECT id, phone, label FROM lead_numbers WHERE tenant_id = :tenantId AND lead_id = :id ORDER BY sort_order, created_at`, { id });
      return rows.map((r) => ({ id: r.id as string, phone: mask(r.phone as string) ?? '', label: (r.label as string | null) ?? null }));
    });
  }

  /** Calls, chats and callbacks with this customer, in one place. */
  /** For the agent answering a chat: the lead with the number or e-mail the visitor gave, and that customer's timeline. */
  byChat(actor: AuthUser, sessionId: string): Promise<ChatCustomer> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [chat] = await tx.query(`SELECT visitor_contact, agent_id FROM chat_sessions WHERE tenant_id = :tenantId AND id = :s`, { s: sessionId });
      if (!chat || (chat.agent_id !== actor.userId && !this.seesAll(actor))) throw new NotFoundException('Chat not found');
      const contact = String(chat.visitor_contact ?? '').trim().toLowerCase();
      const phone = normalizeMobile(contact);
      const match = phone
        ? 'AND (l.phone = :v OR EXISTS (SELECT 1 FROM lead_numbers n WHERE n.tenant_id = :tenantId AND n.lead_id = l.id AND n.phone = :v))'
        : contact.includes('@') ? 'AND LOWER(l.email) = :v' : null;
      const rows = match ? await tx.query(`${LEAD_SQL} ${match} ORDER BY l.updated_at DESC LIMIT 20`, { v: phone ?? contact }) : [];
      const lead = rows.find((r) => this.seesAll(actor) || r.assigned_user_id === actor.userId);
      if (!lead) return { lead: null, view: null };
      return { lead: { id: lead.id as string, name: lead.name as string }, view: await customerView(tx, lead) };
    });
  }

  overview(actor: AuthUser, id: string) {
    return this.db.withTenant(actor.tenantId, async (tx) => customerView(tx, await this.load(tx, actor, id)));
  }

  addNumber(actor: AuthUser, id: string, dto: LeadNumberDto, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const lead = await this.load(tx, actor, id, true);
      const phone = normalizeMobile(dto.phone);
      if (!phone) throw new BadRequestException('Enter a valid mobile number');
      if (phone === lead.phone) throw new ConflictException('That is already the main number of this lead');
      const [c] = await tx.query(`SELECT COUNT(*) AS n, COALESCE(MAX(sort_order), 0) AS m FROM lead_numbers WHERE tenant_id = :tenantId AND lead_id = :id`, { id });
      if (Number(c.n) >= MAX_EXTRA_NUMBERS) throw new BadRequestException(`A lead can have ${MAX_EXTRA_NUMBERS} other numbers at most`);
      if ((await tx.query(`SELECT 1 FROM leads WHERE tenant_id = :tenantId AND record_status = 1 AND phone = :p`, { p: phone })).length) throw new ConflictException(`A lead with the number ${phone} already exists`);
      const nid = newId();
      try {
        await tx.execute(`INSERT INTO lead_numbers (id, tenant_id, lead_id, phone, label, sort_order) VALUES (:nid, :tenantId, :id, :p, :l, :o)`, { nid, id, p: phone, l: clean(dto.label), o: Number(c.m) + 1 });
      } catch (e) { throw dupe(e) ? new ConflictException(`${phone} is already kept for a lead`) : e; }
      await this.note(tx, id, 'updated', actor.userId, 'Another number added');
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'lead.number_added', entityType: 'lead', entityId: id }, ctx);
      const mask = await numberMasker(tx, actor);
      return { id: nid, phone: mask(phone) ?? '', label: clean(dto.label) };
    });
  }

  removeNumber(actor: AuthUser, id: string, numberId: string, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      await this.load(tx, actor, id, true);
      const r = await tx.execute(`DELETE FROM lead_numbers WHERE tenant_id = :tenantId AND lead_id = :id AND id = :n`, { id, n: numberId });
      if (!(r as { affectedRows?: number }).affectedRows) throw new NotFoundException('Number not found');
      await this.note(tx, id, 'updated', actor.userId, 'A number was removed');
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'lead.number_removed', entityType: 'lead', entityId: id }, ctx);
    });
  }

  private async load(tx: SqlRunner, actor: AuthUser, id: string, forWrite = false): Promise<Row> {
    const [row] = await tx.query(`${LEAD_SQL} AND l.id = :id`, { id });
    if (!row || (!this.seesAll(actor) && row.assigned_user_id !== actor.userId)) throw new NotFoundException('Lead not found');
    if (forWrite && row.archived_at) throw new BadRequestException('The lead is archived. Restore it to change it.');
    return row;
  }

  private async assertLinks(tx: SqlRunner, campaignId?: string, userId?: string) {
    if (campaignId && !(await tx.query(`SELECT 1 FROM campaigns WHERE tenant_id = :tenantId AND record_status = 1 AND id = :c`, { c: campaignId })).length) throw new BadRequestException('Campaign not found');
    if (userId && !(await tx.query(`SELECT 1 FROM users WHERE tenant_id = :tenantId AND record_status = 1 AND id = :u`, { u: userId })).length) throw new BadRequestException('Agent not found');
  }
}

@ApiTags('leads')
@ApiBearerAuth()
@Controller({ path: 'leads', version: '1' })
export class LeadsController {
  constructor(private readonly svc: LeadsService, private readonly hooks: IntegrationsService) {}

  @Get() @RequirePermissions('contacts:read')
  list(@CurrentUser() u: AuthUser, @Query() q: LeadFilter) { return this.svc.list(u, q); }

  @Get('export') @RequirePermissions('contacts:read')
  async export(@CurrentUser() u: AuthUser, @Query() q: LeadFilter, @Res({ passthrough: true }) res: Response) {
    const { csv, filename } = await this.svc.exportCsv(u, q);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store' });
    return new StreamableFile(Buffer.from(csv, 'utf8'));
  }

  @Post('import') @HttpCode(200) @RequirePermissions('contacts:manage') @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_LEAD_FILE_BYTES, files: 1, fields: 5, parts: 8 } }))
  import(@CurrentUser() u: AuthUser, @UploadedFile() file: Express.Multer.File | undefined, @Body('campaignId') campaignId: string | undefined, @ReqContext() ctx: RequestContext) {
    if (!file) throw new BadRequestException(`Attach the file in the "file" form field. ${XLSX_CSV_NOTE}`);
    if (campaignId && !/^[0-9a-f-]{36}$/i.test(campaignId)) throw new BadRequestException('campaignId is not valid');
    return this.svc.importFile(u, file, campaignId || undefined, ctx);
  }

  @Post('allocate') @HttpCode(200) @RequirePermissions('contacts:manage')
  allocate(@CurrentUser() u: AuthUser, @Body() dto: AllocateDto, @ReqContext() ctx: RequestContext) { return this.svc.allocate(u, dto, ctx); }

  @Post() @RequirePermissions('contacts:manage')
  async create(@CurrentUser() u: AuthUser, @Body() dto: CreateLeadDto, @ReqContext() ctx: RequestContext) {
    const v = await this.svc.create(u, dto, ctx);
    this.hooks.emit(u.tenantId, 'lead.created', { leadId: v.id, name: v.name, phone: v.phone, campaignId: v.campaignId });
    return v;
  }

  @Get(':id') @RequirePermissions('contacts:read')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u, id); }

  @Patch(':id') @RequirePermissions('contacts:read')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateLeadDto, @ReqContext() ctx: RequestContext) { return this.svc.update(u, id, dto, ctx); }

  @Get('by-chat/:sessionId') @RequirePermissions('contacts:read', 'calls:make')
  byChat(@CurrentUser() u: AuthUser, @Param('sessionId', ParseUUIDPipe) sessionId: string) { return this.svc.byChat(u, sessionId); }

  @Get(':id/overview') @RequirePermissions('contacts:read')
  overview(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.overview(u, id); }

  @Get(':id/numbers') @RequirePermissions('contacts:read')
  numbers(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.numbers(u, id); }

  @Post(':id/numbers') @RequirePermissions('contacts:read')
  addNumber(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: LeadNumberDto, @ReqContext() ctx: RequestContext) { return this.svc.addNumber(u, id, dto, ctx); }

  @Delete(':id/numbers/:numberId') @HttpCode(204) @RequirePermissions('contacts:read')
  removeNumber(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('numberId', ParseUUIDPipe) numberId: string, @ReqContext() ctx: RequestContext) { return this.svc.removeNumber(u, id, numberId, ctx); }

  @Post(':id/notes') @HttpCode(204) @RequirePermissions('contacts:read')
  note(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: NoteDto) { return this.svc.addNote(u, id, dto.text); }

  @Post(':id/disposition') @HttpCode(200) @RequirePermissions('contacts:read')
  async disposition(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: LeadDispositionDto, @ReqContext() ctx: RequestContext) {
    const v = await this.svc.applyDisposition(u, id, dto, ctx);
    this.hooks.emit(u.tenantId, 'lead.outcome', { leadId: v.id, status: v.status, dispositionId: dto.dispositionId, userId: u.userId });
    return v;
  }

  @Post(':id/archive') @HttpCode(200) @RequirePermissions('contacts:manage')
  archive(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.setArchived(u, id, true, ctx); }

  @Post(':id/restore') @HttpCode(200) @RequirePermissions('contacts:manage')
  restore(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.setArchived(u, id, false, ctx); }

  @Delete(':id') @HttpCode(204) @RequirePermissions('contacts:manage')
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.remove(u, id, ctx); }
}
