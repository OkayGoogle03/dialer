import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Headers, HttpCode, Injectable, Param, ParseUUIDPipe, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { CobrowseView } from '@dialer/shared-types';
import { IsBoolean } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, Public, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { Database } from '../database/database';
import { ChatService } from './chat';

/** The largest copy of a page that is taken: enough for an ordinary web page with its styles. */
export const MAX_PAGE_BYTES = 900_000;
const num = (v: unknown) => Number(v ?? 0);
/** A size or scroll position as sent by a web page: a whole number in a sensible range. */
const size = (v: unknown) => Math.min(100_000, Math.max(0, Math.round(Number(v) || 0)));
/** The page's address without what follows the question mark, which often holds personal things. */
const address = (v: unknown) => { try { const u = new URL(String(v)); return /^https?:$/.test(u.protocol) ? (u.origin + u.pathname).slice(0, 300) : null; } catch { return null; } };

export class CobrowseAnswerDto { @ApiProperty() @IsBoolean() allow: boolean }

/**
 * Co-browsing: the agent asks to see the page, the visitor agrees or not, and while they agree their page is copied here every few
 * seconds. It is for looking only; nothing the agent does reaches the visitor's page. Either side can stop it, which wipes the copy.
 */
@Injectable()
export class CobrowseService {
  constructor(private readonly db: Database, private readonly chat: ChatService, private readonly audit: AuditService) {}

  ask(actor: AuthUser, id: string, ctx: RequestContext): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const s = await this.chat.owned(tx, actor, id, true);
      if (s.status !== 'active') throw new ConflictException('This chat has ended');
      // asking again while it is already on changes nothing
      await tx.execute(
        `INSERT INTO chat_cobrowse (session_id, tenant_id, status) VALUES (:id, :tenantId, 'asked')
         ON DUPLICATE KEY UPDATE status = IF(status = 'on', 'on', 'asked'), updated_at = UTC_TIMESTAMP(3)`, { id });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'chat.cobrowse_asked', entityType: 'chat', entityId: id }, ctx);
    });
  }

  stop(actor: AuthUser, id: string): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      await this.chat.owned(tx, actor, id, true);
      await tx.execute(`DELETE FROM chat_cobrowse WHERE tenant_id = :tenantId AND session_id = :id`, { id });
    });
  }

  /** The copy is sent only when it is newer than the one the agent already has. */
  look(actor: AuthUser, id: string, have: number): Promise<CobrowseView> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const s = await this.chat.owned(tx, actor, id, true);
      const [c] = await tx.query(`SELECT status, url, width, height, scroll_x, scroll_y, version FROM chat_cobrowse WHERE tenant_id = :tenantId AND session_id = :id`, { id });
      if (!c || s.status !== 'active') return { status: 'off' };
      const view: CobrowseView = { status: c.status, url: c.url ?? null, width: num(c.width), height: num(c.height), scrollX: num(c.scroll_x), scrollY: num(c.scroll_y), version: num(c.version) };
      if (c.status === 'on' && num(c.version) > have) {
        const [p] = await tx.query(`SELECT page FROM chat_cobrowse WHERE tenant_id = :tenantId AND session_id = :id`, { id });
        if (p?.page) view.page = p.page as string;
      }
      return view;
    });
  }

  async answer(slug: string, id: string, token: string | undefined, allow: boolean): Promise<void> {
    const t = await this.chat.tenantOf(slug);
    await this.db.withTenant(t.id, async (tx) => {
      const s = await this.chat.mine(tx, id, token);
      if (!allow) { await tx.execute(`DELETE FROM chat_cobrowse WHERE tenant_id = :tenantId AND session_id = :id`, { id }); return; }
      // the visitor can only agree to what was asked
      const r = await tx.execute(`UPDATE chat_cobrowse SET status = 'on', updated_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND session_id = :id AND status = 'asked'`, { id });
      if (s.status !== 'active' || r.affectedRows !== 1) throw new ConflictException('There is nothing to allow');
      await this.audit.log(tx, { action: 'chat.cobrowse_allowed', entityType: 'chat', entityId: id });
    });
  }

  async page(slug: string, id: string, token: string | undefined, file: Express.Multer.File | undefined, about: Record<string, unknown>): Promise<void> {
    if (!file?.buffer.length) throw new BadRequestException('No page was sent');
    if (file.buffer.length > MAX_PAGE_BYTES) throw new BadRequestException('This page is too large to show');
    const t = await this.chat.tenantOf(slug);
    await this.db.withTenant(t.id, async (tx) => {
      const s = await this.chat.mine(tx, id, token);
      const r = s.status === 'active' ? await tx.execute(
        `UPDATE chat_cobrowse SET page = :p, url = :u, width = :w, height = :h, scroll_x = :x, scroll_y = :y, version = version + 1, updated_at = UTC_TIMESTAMP(3)
          WHERE tenant_id = :tenantId AND session_id = :id AND status = 'on'`,
        { id, p: file.buffer.toString('utf8'), u: address(about.url), w: size(about.width), h: size(about.height), x: size(about.x), y: size(about.y) }) : null;
      if (r?.affectedRows !== 1) throw new ConflictException('The page is not being shared');
    });
  }
}

@ApiTags('chat')
@ApiBearerAuth()
@Controller({ path: 'chat/sessions/:id/cobrowse', version: '1' })
export class CobrowseController {
  constructor(private readonly svc: CobrowseService) {}

  @Get() @Throttle({ default: { limit: 120, ttl: 60_000 } }) @RequirePermissions('calls:make')
  look(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('v') v = '0') { return this.svc.look(u, id, size(v)); }

  @Post() @HttpCode(204) @RequirePermissions('calls:make')
  ask(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.ask(u, id, ctx); }

  @Delete() @HttpCode(204) @RequirePermissions('calls:make')
  stop(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.stop(u, id); }
}

@ApiTags('public chat')
@Controller({ path: 'public/chat/:id/cobrowse', version: '1' })
export class PublicCobrowseController {
  constructor(private readonly svc: CobrowseService) {}

  @Public() @Post() @HttpCode(204) @Throttle({ default: { limit: 20, ttl: 60_000 } })
  answer(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CobrowseAnswerDto, @Query('c') c = '', @Headers('x-chat-token') token?: string) { return this.svc.answer(c, id, token, dto.allow); }

  @Public() @Post('page') @HttpCode(204) @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('page', { storage: memoryStorage(), limits: { fileSize: MAX_PAGE_BYTES + 1, files: 1, fields: 5, parts: 8 } }))
  page(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File | undefined, @Body() about: Record<string, unknown>, @Query('c') c = '', @Headers('x-chat-token') token?: string) {
    return this.svc.page(c, id, token, file, about ?? {});
  }
}
