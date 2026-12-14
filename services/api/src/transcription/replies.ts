import { Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import type { SuggestedReplyView } from '@dialer/shared-types';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsString, Length } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { Database, newId, Row, SqlRunner } from '../database/database';

const MAX_TOPICS = 100;

export class SuggestedReplyDto {
  @ApiProperty() @IsString() @Length(2, 80) topic: string;
  /** what the customer says to bring these up; none: shown for a question no other topic covers */
  @ApiProperty({ type: [String] }) @IsArray() @ArrayMaxSize(60) @IsString({ each: true }) @Length(1, 60, { each: true }) words: string[];
  @ApiProperty({ type: [String] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(36) @IsString({ each: true }) @Length(2, 300, { each: true }) replies: string[];
}

const tidy = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ');
/** Stored one per line, so a comma may be part of a reply. */
const list = (v: unknown) => String(v ?? '').split('\n').filter(Boolean);
const view = (r: Row): SuggestedReplyView => ({ id: r.id as string, topic: r.topic as string, words: list(r.words), replies: list(r.replies) });

function clean(dto: SuggestedReplyDto) {
  const topic = tidy(dto.topic);
  const words = [...new Set(dto.words.map(tidy).filter(Boolean))];
  const replies = dto.replies.map(tidy).filter((r) => r.length >= 2);
  if (topic.length < 2) throw new ConflictException('Give the topic a name of at least two characters');
  if (!replies.length) throw new ConflictException('Write at least one reply');
  return { topic, words, replies };
}

/** The company's own ready answers. Nothing is generated: an agent sees exactly what an administrator wrote. */
@Injectable()
export class SuggestedRepliesService {
  constructor(private readonly db: Database, private readonly audit: AuditService) {}

  list(actor: AuthUser): Promise<SuggestedReplyView[]> {
    return this.db.withTenant(actor.tenantId, async (tx) => (await tx.query(`SELECT id, topic, words, replies FROM suggested_replies WHERE tenant_id = :tenantId ORDER BY topic`)).map(view));
  }

  add(actor: AuthUser, dto: SuggestedReplyDto, ctx: RequestContext): Promise<SuggestedReplyView> {
    const v = clean(dto);
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const topics = await this.topics(tx);
      if (topics.some((t) => t.topic.toLowerCase() === v.topic.toLowerCase())) throw new ConflictException('That topic is already on the list');
      if (topics.length >= MAX_TOPICS) throw new ConflictException(`The list can hold ${MAX_TOPICS} topics. Remove one first.`);
      const id = newId();
      await tx.execute(`INSERT INTO suggested_replies (id, tenant_id, topic, words, replies, created_by) VALUES (:id, :tenantId, :t, :w, :r, :u)`,
        { id, t: v.topic, w: v.words.join('\n'), r: v.replies.join('\n'), u: actor.userId });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'suggested_reply.added', entityType: 'suggested_reply', entityId: id }, ctx);
      return { id, ...v };
    });
  }

  change(actor: AuthUser, id: string, dto: SuggestedReplyDto, ctx: RequestContext): Promise<SuggestedReplyView> {
    const v = clean(dto);
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const topics = await this.topics(tx);
      if (!topics.some((t) => t.id === id)) throw new NotFoundException('Topic not found');
      if (topics.some((t) => t.id !== id && t.topic.toLowerCase() === v.topic.toLowerCase())) throw new ConflictException('That topic is already on the list');
      await tx.execute(`UPDATE suggested_replies SET topic = :t, words = :w, replies = :r WHERE tenant_id = :tenantId AND id = :id`,
        { id, t: v.topic, w: v.words.join('\n'), r: v.replies.join('\n') });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'suggested_reply.changed', entityType: 'suggested_reply', entityId: id }, ctx);
      return { id, ...v };
    });
  }

  remove(actor: AuthUser, id: string, ctx: RequestContext): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const r = await tx.execute(`DELETE FROM suggested_replies WHERE tenant_id = :tenantId AND id = :id`, { id });
      if (!r.affectedRows) throw new NotFoundException('Topic not found');
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'suggested_reply.removed', entityType: 'suggested_reply', entityId: id }, ctx);
    });
  }

  private async topics(tx: SqlRunner) {
    return (await tx.query(`SELECT id, topic FROM suggested_replies WHERE tenant_id = :tenantId`)).map((r) => ({ id: r.id as string, topic: String(r.topic) }));
  }
}

@ApiTags('transcription')
@ApiBearerAuth()
@Controller({ path: 'transcription/replies', version: '1' })
export class SuggestedRepliesController {
  constructor(private readonly svc: SuggestedRepliesService) {}

  /** Everyone who makes calls reads them; only an administrator writes them. */
  @Get() @RequirePermissions('calls:make')
  list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }

  @Post() @RequirePermissions('tenant:manage')
  add(@CurrentUser() u: AuthUser, @Body() dto: SuggestedReplyDto, @ReqContext() ctx: RequestContext) { return this.svc.add(u, dto, ctx); }

  @Put(':id') @RequirePermissions('tenant:manage')
  change(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SuggestedReplyDto, @ReqContext() ctx: RequestContext) { return this.svc.change(u, id, dto, ctx); }

  @Delete(':id') @HttpCode(204) @RequirePermissions('tenant:manage')
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.remove(u, id, ctx); }
}
