import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { Database, newId, Row } from '../database/database';

const MAX_ARTICLES = 500;
const PAGE = 50;

export class ArticleDto {
  @ApiProperty() @IsString() @Length(1, 150) title: string;
  @ApiProperty() @IsString() @Length(1, 10000) body: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) tags?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
  @ApiPropertyOptional({ description: 'Show to visitors in the website chat' }) @IsOptional() @IsBoolean() public?: boolean;
}

const view = (r: Row) => ({ id: r.id as string, title: r.title as string, body: r.body as string, tags: (r.tags as string | null) ?? null, active: !!r.active, public: !!r.public_to_visitors, updatedAt: (r.updated_at as Date).toISOString() });

/** Answers, scripts and product notes the company writes once and every agent can look up during a call or chat. */
@Injectable()
export class KnowledgeService {
  constructor(private readonly db: Database, private readonly audit: AuditService) {}

  /** Every word typed must appear in the title, the text or the tags. People who write articles also see hidden ones. */
  search(actor: AuthUser, q?: string) {
    const words = (q ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
    const p: Record<string, unknown> = {};
    let sql = actor.permissions.has('tenant:manage') ? '' : ' AND active = 1';
    words.forEach((w, i) => {
      sql += ` AND LOWER(CONCAT(title, ' ', COALESCE(tags, ''), ' ', body)) LIKE :w${i}`;
      p[`w${i}`] = `%${w.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    });
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [{ n }] = await tx.query(`SELECT COUNT(*) AS n FROM kb_articles WHERE tenant_id = :tenantId${sql}`, p);
      const rows = await tx.query(`SELECT * FROM kb_articles WHERE tenant_id = :tenantId${sql} ORDER BY title, id LIMIT ${PAGE}`, p);
      return { total: Number(n), items: rows.map(view) };
    });
  }

  private fields(dto: ArticleDto) {
    const t = dto.title.trim();
    const b = dto.body.trim();
    if (!t || !b) throw new BadRequestException('Give the article a title and some text');
    return { t, b, g: dto.tags?.trim() || null, a: dto.active === false ? 0 : 1, pub: dto.public === undefined ? null : dto.public ? 1 : 0 };
  }

  create(actor: AuthUser, dto: ArticleDto, ctx: RequestContext) {
    const f = this.fields(dto);
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [{ n }] = await tx.query(`SELECT COUNT(*) AS n FROM kb_articles WHERE tenant_id = :tenantId`);
      if (Number(n) >= MAX_ARTICLES) throw new BadRequestException(`A company can have at most ${MAX_ARTICLES} articles`);
      const id = newId();
      await tx.execute(`INSERT INTO kb_articles (id, tenant_id, title, body, tags, active, public_to_visitors, updated_by) VALUES (:id, :tenantId, :t, :b, :g, :a, COALESCE(:pub, 0), :u)`, { id, ...f, u: actor.userId });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'kb.article_created', entityType: 'kb_article', entityId: id }, ctx);
      const [row] = await tx.query(`SELECT * FROM kb_articles WHERE tenant_id = :tenantId AND id = :id`, { id });
      return view(row);
    });
  }

  update(actor: AuthUser, id: string, dto: ArticleDto, ctx: RequestContext) {
    const f = this.fields(dto);
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [found] = await tx.query(`SELECT 1 FROM kb_articles WHERE tenant_id = :tenantId AND id = :id`, { id });
      if (!found) throw new NotFoundException('Article not found');
      await tx.execute(`UPDATE kb_articles SET title = :t, body = :b, tags = :g, active = :a, public_to_visitors = COALESCE(:pub, public_to_visitors), updated_by = :u, updated_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND id = :id`, { id, ...f, u: actor.userId });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'kb.article_updated', entityType: 'kb_article', entityId: id }, ctx);
      const [row] = await tx.query(`SELECT * FROM kb_articles WHERE tenant_id = :tenantId AND id = :id`, { id });
      return view(row);
    });
  }

  remove(actor: AuthUser, id: string, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const r = await tx.execute(`DELETE FROM kb_articles WHERE tenant_id = :tenantId AND id = :id`, { id });
      if (!r.affectedRows) throw new NotFoundException('Article not found');
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'kb.article_deleted', entityType: 'kb_article', entityId: id }, ctx);
    });
  }
}

@ApiTags('knowledge')
@ApiBearerAuth()
@Controller({ path: 'knowledge', version: '1' })
export class KnowledgeController {
  constructor(private readonly svc: KnowledgeService) {}

  @Get() @RequirePermissions('contacts:read')
  search(@CurrentUser() u: AuthUser, @Query('q') q?: string) { return this.svc.search(u, typeof q === 'string' ? q.slice(0, 200) : undefined); }

  @Post() @RequirePermissions('tenant:manage')
  create(@CurrentUser() u: AuthUser, @Body() dto: ArticleDto, @ReqContext() ctx: RequestContext) { return this.svc.create(u, dto, ctx); }

  @Put(':id') @RequirePermissions('tenant:manage')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ArticleDto, @ReqContext() ctx: RequestContext) { return this.svc.update(u, id, dto, ctx); }

  @Delete(':id') @HttpCode(204) @RequirePermissions('tenant:manage')
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.remove(u, id, ctx); }
}
