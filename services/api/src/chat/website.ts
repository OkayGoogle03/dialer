import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Injectable, NotFoundException, Post, Query } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsDateString, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import { Public } from '../common/auth/decorators';
import { Database, newId, SqlRunner } from '../database/database';
import { IntegrationsService } from '../integrations/integrations';
import { normalizeMobile } from '../leads/phone';

const MAX_DAYS_AHEAD = 14;
/** Requests from websites still waiting to be called, so a script cannot fill a company's lists. */
const MAX_OPEN_REQUESTS = 200;
const HELP_SHOWN = 3;

export class CallMeDto {
  @ApiProperty() @IsString() @Length(2, 60) c: string;
  @ApiProperty() @IsString() @Length(1, 100) name: string;
  @ApiProperty() @IsString() @Length(8, 20) phone: string;
  @ApiPropertyOptional({ description: 'When to call. Left out, as soon as possible.' }) @IsOptional() @IsDateString() at?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) note?: string;
}

/** What a visitor can do without starting a chat: ask to be called, and read the help articles the company shows. */
@Injectable()
export class WebsiteService {
  constructor(private readonly db: Database, private readonly audit: AuditService, private readonly hooks: IntegrationsService) {}

  private async tenantOf(slug: string) {
    const t = await this.db.resolveTenant({ slug });
    if (!t || t.status !== 'active') throw new NotFoundException('Chat is not available');
    return t;
  }

  private async settings(tx: SqlRunner) {
    const [s] = await tx.query(`SELECT enabled, callback_enabled FROM chat_settings WHERE tenant_id = :tenantId`);
    if (!s?.enabled) throw new NotFoundException('Chat is not available');
    return { callback: !!s.callback_enabled };
  }

  /** Who should call a new customer: someone who may call and see callbacks, preferring those at the chat inbox, then the one with the fewest waiting. */
  private async caller(tx: SqlRunner): Promise<string | null> {
    const may = (perm: string) => `EXISTS (SELECT 1 FROM user_roles ur JOIN role_permissions rp ON rp.role_id = ur.role_id AND rp.tenant_id = :tenantId
      WHERE ur.tenant_id = :tenantId AND ur.user_id = u.id AND rp.permission_key = '${perm}')`;
    const [u] = await tx.query(
      `SELECT u.id,
              EXISTS (SELECT 1 FROM chat_agents a WHERE a.tenant_id = :tenantId AND a.user_id = u.id AND a.last_seen_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 12 HOUR)) AS here,
              (SELECT COUNT(*) FROM callbacks b WHERE b.tenant_id = :tenantId AND b.user_id = u.id AND b.status = 'pending') AS n
         FROM users u WHERE u.tenant_id = :tenantId AND u.record_status = 1 AND u.status = 'active' AND ${may('calls:make')} AND ${may('contacts:read')}
        ORDER BY here DESC, n, u.id LIMIT 1`);
    return (u?.id as string) ?? null;
  }

  async callMe(dto: CallMeDto): Promise<{ received: true }> {
    const t = await this.tenantOf(dto.c.toLowerCase());
    const name = dto.name.normalize('NFC').replace(/\s+/g, ' ').trim();
    const phone = normalizeMobile(dto.phone);
    if (!name) throw new BadRequestException('Give your name');
    if (!phone) throw new BadRequestException('Enter a valid mobile number');
    const now = Date.now();
    const when = dto.at ? new Date(dto.at) : new Date(now);
    if (dto.at && (when.getTime() < now - 60_000 || when.getTime() > now + MAX_DAYS_AHEAD * 86_400_000)) throw new BadRequestException(`Choose a time in the next ${MAX_DAYS_AHEAD} days`);

    const made = await this.db.withTenant(t.id, async (tx) => {
      if (!(await this.settings(tx)).callback) throw new NotFoundException('Call requests are not available');
      if ((await tx.query(`SELECT 1 FROM dnc_numbers WHERE tenant_id = :tenantId AND record_status = 1 AND phone = :p`, { p: phone })).length) {
        throw new ConflictException('We cannot take a call request for this number. Please use the chat.');
      }
      const [{ n }] = await tx.query(`SELECT COUNT(*) AS n FROM callbacks WHERE tenant_id = :tenantId AND status = 'pending' AND created_by IS NULL`);
      if (Number(n) >= MAX_OPEN_REQUESTS) throw new ConflictException('Too many call requests are waiting. Please try again later.');

      const [lead] = await tx.query(
        `SELECT l.id, l.assigned_user_id FROM leads l WHERE l.tenant_id = :tenantId AND l.record_status = 1
            AND (l.phone = :p OR l.id IN (SELECT lead_id FROM lead_numbers WHERE tenant_id = :tenantId AND phone = :p)) LIMIT 1`, { p: phone });
      // someone who only knows a number must not be able to move a call that is already planned for it
      if (lead && (await tx.query(`SELECT 1 FROM callbacks WHERE tenant_id = :tenantId AND lead_id = :l AND status = 'pending'`, { l: lead.id })).length) return null;

      const agent = (lead?.assigned_user_id as string | null) ?? (await this.caller(tx));
      const leadId = (lead?.id as string) ?? newId();
      if (!lead) {
        await tx.execute(`INSERT INTO leads (id, tenant_id, name, phone, source, status, assigned_user_id) VALUES (:id, :tenantId, :n, :p, 'Website', :st, :u)`,
          { id: leadId, n: name, p: phone, st: agent ? 'assigned' : 'new', u: agent });
      }
      await tx.execute(`UPDATE leads SET assigned_user_id = COALESCE(assigned_user_id, :u), archived_at = NULL, next_follow_up_at = :w WHERE tenant_id = :tenantId AND id = :l`, { l: leadId, u: agent, w: when });
      const id = newId();
      const note = `Website: ${name}${dto.note?.trim() ? ` - ${dto.note.trim()}` : ''}`.slice(0, 300);
      await tx.execute(`INSERT INTO callbacks (id, tenant_id, lead_id, user_id, scheduled_at, note) VALUES (:id, :tenantId, :l, :u, :w, :n)`, { id, l: leadId, u: agent, w: when, n: note });
      await tx.execute(`INSERT INTO lead_history (id, tenant_id, lead_id, kind, summary) VALUES (:id, :tenantId, :l, 'callback', :s)`, { id: newId(), l: leadId, s: 'Asked on the website to be called' });
      await this.audit.log(tx, { action: 'callback.asked_on_website', entityType: 'callback', entityId: id });
      return { callbackId: id, leadId, scheduledAt: when.toISOString() };
    });
    if (made) this.hooks.emit(t.id, 'callback.created', made);
    // the same answer either way, so the page does not tell a stranger what is planned for a number
    return { received: true };
  }

  /** Up to three of the company's public articles that share words with what the visitor is typing. */
  async help(slug: string, q: string): Promise<{ title: string; body: string }[]> {
    const t = await this.tenantOf(slug);
    const words = [...new Set(q.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length >= 3))].slice(0, 8);
    if (!words.length) return [];
    return this.db.withTenant(t.id, async (tx) => {
      await this.settings(tx);
      const rows = await tx.query(`SELECT title, body, tags FROM kb_articles WHERE tenant_id = :tenantId AND active = 1 AND public_to_visitors = 1 ORDER BY title LIMIT 500`);
      return rows
        .map((r) => {
          const head = `${r.title} ${r.tags ?? ''}`.toLowerCase();
          const body = String(r.body).toLowerCase();
          // a word in the title or tags counts for more than one in the text
          return { title: r.title as string, body: r.body as string, score: words.reduce((n, w) => n + (head.includes(w) ? 3 : body.includes(w) ? 1 : 0), 0) };
        })
        .filter((r) => r.score >= 2)
        .sort((a, b) => b.score - a.score)
        .slice(0, HELP_SHOWN)
        .map(({ title, body }) => ({ title, body }));
    });
  }
}

@ApiTags('chat')
@Controller({ path: 'public/chat', version: '1' })
export class WebsiteController {
  constructor(private readonly svc: WebsiteService) {}

  @Public() @Post('callback') @HttpCode(200) @Throttle({ default: { limit: 3, ttl: 60_000 } })
  callMe(@Body() dto: CallMeDto) { return this.svc.callMe(dto); }

  @Public() @Get('help') @Throttle({ default: { limit: 40, ttl: 60_000 } })
  help(@Query('c') c = '', @Query('q') q = '') { return this.svc.help(c.toLowerCase(), String(q).slice(0, 200)); }
}
