import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { BadRequestException, Body, ConflictException, Controller, Get, Headers, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { ChatCanned, ChatInbox, ChatInboxItem, ChatMessageView, ChatSettings, ChatStats, ChatThread, PublicChatConfig } from '@dialer/shared-types';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsOptional, IsString, Length, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { localHhmm } from '../agent/agent';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, Public, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { Database, newId, Row, SqlRunner } from '../database/database';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const ONLINE_SECONDS = 20; // an agent counts as online this long after their inbox last asked
const MAX_WAITING = 200;
const KEEP_DAYS = 90;
const WAITING_TIMEOUT_HOURS = 6;
const IDLE_MINUTES = 60;
const num = (v: unknown) => Number(v ?? 0);
const clean = (s: string) => s.normalize('NFC').replace(/\r\n/g, '\n').trim();
/** A message with something in it; spaces and blank lines alone are not a message. */
const textOf = (s: string) => { const t = clean(s); if (!t) throw new BadRequestException('Write a message'); return t; };

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');
const sameToken = (token: string | undefined, hash: string) => {
  if (!token) return false;
  const a = Buffer.from(hashOf(token));
  const b = Buffer.from(hash);
  return a.length === b.length && timingSafeEqual(a, b);
};

export class StartChatDto {
  @ApiProperty() @IsString() @Length(2, 60) c: string;
  @ApiProperty() @IsString() @Length(1, 100) name: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) contact?: string;
  @ApiProperty() @IsString() @Length(1, 2000) message: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) pageUrl?: string;
}
export class MessageDto { @ApiProperty() @IsString() @Length(1, 2000) body: string }
export class CloseChatDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(5) rating?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) comment?: string;
}
export class SettingsDto {
  @ApiProperty() @IsBoolean() enabled: boolean;
  @ApiProperty() @IsString() @Length(1, 300) welcomeMessage: string;
  @ApiProperty() @IsString() @Length(1, 300) offlineMessage: string;
  @ApiProperty({ nullable: true }) @ValidateIf((_, v) => v !== null) @Matches(HHMM) hoursStart: string | null;
  @ApiProperty({ nullable: true }) @ValidateIf((_, v) => v !== null) @Matches(HHMM) hoursEnd: string | null;
  @ApiProperty() @IsInt() @Min(10) @Max(3600) firstReplySeconds: number;
  @ApiProperty() @IsInt() @Min(1) @Max(10) maxChatsPerAgent: number;
}
export class CannedItemDto {
  @ApiProperty() @IsString() @Length(2, 60) title: string;
  @ApiProperty() @IsString() @Length(2, 500) body: string;
}
export class CannedDto { @ApiProperty({ type: [CannedItemDto] }) @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => CannedItemDto) items: CannedItemDto[] }

const DEFAULTS: ChatSettings = {
  enabled: false, welcomeMessage: 'Hello! How can we help you?', hoursStart: null, hoursEnd: null, firstReplySeconds: 60, maxChatsPerAgent: 3,
  offlineMessage: 'We are not online right now. Leave your message and we will reply here as soon as we are back.',
};

/**
 * Web chat. A visitor on a company's website talks to its agents through pages of the dialer itself. Nothing leaves the system and no
 * outside service is used. The live parts are short polls, since the API has no always-open connections.
 */
@Injectable()
export class ChatService {
  constructor(private readonly db: Database, private readonly audit: AuditService) {}

  // ---------------------------------------------------------------- settings

  private async settings(tx: SqlRunner): Promise<ChatSettings> {
    const [r] = await tx.query(`SELECT * FROM chat_settings WHERE tenant_id = :tenantId`);
    return !r ? DEFAULTS : {
      enabled: !!r.enabled, welcomeMessage: r.welcome_message, offlineMessage: r.offline_message, hoursStart: r.hours_start ?? null, hoursEnd: r.hours_end ?? null,
      firstReplySeconds: num(r.first_reply_seconds), maxChatsPerAgent: num(r.max_chats_per_agent),
    };
  }

  getSettings(actor: AuthUser): Promise<ChatSettings> { return this.db.withTenant(actor.tenantId, (tx) => this.settings(tx)); }

  saveSettings(actor: AuthUser, dto: SettingsDto, ctx: RequestContext): Promise<ChatSettings> {
    if (!!dto.hoursStart !== !!dto.hoursEnd) throw new BadRequestException('Give both the start and the end of the hours, or neither');
    if (dto.hoursStart && dto.hoursEnd && dto.hoursStart >= dto.hoursEnd) throw new BadRequestException('The hours must end after they start');
    return this.db.withTenant(actor.tenantId, async (tx) => {
      await tx.execute(
        `INSERT INTO chat_settings (tenant_id, enabled, welcome_message, offline_message, hours_start, hours_end, first_reply_seconds, max_chats_per_agent)
         VALUES (:tenantId, :e, :w, :o, :hs, :he, :f, :m)
         ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), welcome_message = VALUES(welcome_message), offline_message = VALUES(offline_message), hours_start = VALUES(hours_start),
           hours_end = VALUES(hours_end), first_reply_seconds = VALUES(first_reply_seconds), max_chats_per_agent = VALUES(max_chats_per_agent)`,
        { e: dto.enabled ? 1 : 0, w: clean(dto.welcomeMessage), o: clean(dto.offlineMessage), hs: dto.hoursStart, he: dto.hoursEnd, f: dto.firstReplySeconds, m: dto.maxChatsPerAgent });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'chat.settings_saved', entityType: 'chat', entityId: actor.tenantId, metadata: { enabled: dto.enabled } }, ctx);
      return this.settings(tx);
    });
  }

  private async canned(tx: SqlRunner): Promise<ChatCanned[]> {
    return (await tx.query(`SELECT id, title, body FROM chat_canned WHERE tenant_id = :tenantId ORDER BY sort_order, title`)).map((r) => ({ id: r.id as string, title: r.title as string, body: r.body as string }));
  }

  listCanned(actor: AuthUser): Promise<ChatCanned[]> { return this.db.withTenant(actor.tenantId, (tx) => this.canned(tx)); }

  saveCanned(actor: AuthUser, dto: CannedDto, ctx: RequestContext): Promise<ChatCanned[]> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      await tx.execute(`DELETE FROM chat_canned WHERE tenant_id = :tenantId`);
      let order = 0;
      for (const i of dto.items) await tx.execute(`INSERT INTO chat_canned (id, tenant_id, title, body, sort_order) VALUES (:id, :tenantId, :t, :b, :o)`, { id: newId(), t: clean(i.title), b: clean(i.body), o: order += 10 });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'chat.canned_saved', entityType: 'chat', entityId: actor.tenantId, metadata: { count: dto.items.length } }, ctx);
      return this.canned(tx);
    });
  }

  // ---------------------------------------------------------------- the visitor

  /** Whether an agent has looked at the inbox lately and the company's chat hours (if any) are open. */
  private async online(tx: SqlRunner, s: ChatSettings): Promise<boolean> {
    if (!s.enabled) return false;
    if (s.hoursStart && s.hoursEnd) { const now = localHhmm(); if (now < s.hoursStart || now >= s.hoursEnd) return false; }
    const [r] = await tx.query(`SELECT COUNT(*) AS n FROM chat_agents WHERE tenant_id = :tenantId AND last_seen_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${ONLINE_SECONDS} SECOND)`);
    return num(r.n) > 0;
  }

  private async tenantOf(slug: string) {
    const t = await this.db.resolveTenant({ slug });
    if (!t || t.status !== 'active') throw new NotFoundException('Chat is not available');
    return t;
  }

  async config(slug: string): Promise<PublicChatConfig> {
    const t = await this.tenantOf(slug);
    return this.db.withTenant(t.id, async (tx) => {
      const s = await this.settings(tx);
      return s.enabled ? { enabled: true, online: await this.online(tx, s), company: t.name, welcome: s.welcomeMessage, offlineMessage: s.offlineMessage } : { enabled: false };
    });
  }

  async start(dto: StartChatDto): Promise<{ sessionId: string; token: string; online: boolean }> {
    const t = await this.tenantOf(dto.c);
    const name = clean(dto.name).replace(/\s+/g, ' ');
    const message = clean(dto.message);
    if (!name || !message) throw new BadRequestException('Give your name and a message');
    return this.db.withTenant(t.id, async (tx) => {
      const s = await this.settings(tx);
      if (!s.enabled) throw new NotFoundException('Chat is not available');
      const [w] = await tx.query(`SELECT COUNT(*) AS n FROM chat_sessions WHERE tenant_id = :tenantId AND status = 'waiting'`);
      if (num(w.n) >= MAX_WAITING) throw new ConflictException('Too many people are waiting. Please try again in a while.');
      await tx.execute(`DELETE FROM chat_sessions WHERE tenant_id = :tenantId AND closed_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${KEEP_DAYS} DAY) LIMIT 100`);
      const id = newId();
      const token = randomBytes(24).toString('base64url');
      await tx.execute(
        `INSERT INTO chat_sessions (id, tenant_id, token_hash, visitor_name, visitor_contact, page_url, last_visitor_at) VALUES (:id, :tenantId, :h, :n, :c, :p, UTC_TIMESTAMP(3))`,
        { id, h: hashOf(token), n: name.slice(0, 100), c: dto.contact ? clean(dto.contact).slice(0, 100) || null : null, p: dto.pageUrl ? dto.pageUrl.slice(0, 300) : null });
      await this.add(tx, id, 'visitor', null, message);
      const online = await this.online(tx, s);
      if (!online) await this.add(tx, id, 'system', null, s.offlineMessage);
      return { sessionId: id, token, online };
    });
  }

  /** Writes a message with the next number of the chat. */
  private async add(tx: SqlRunner, sessionId: string, sender: 'visitor' | 'agent' | 'system', userId: string | null, body: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await tx.execute(
          `INSERT INTO chat_messages (tenant_id, session_id, seq, sender, user_id, body)
           SELECT :tenantId, :s, COALESCE(MAX(seq), 0) + 1, :sender, :u, :b FROM chat_messages WHERE tenant_id = :tenantId AND session_id = :s`, { s: sessionId, sender, u: userId, b: body });
        return;
      } catch (e) {
        // two messages written at the same moment picked the same number: the second one takes the next
        if ((e as { code?: string }).code !== 'ER_DUP_ENTRY' || attempt >= 3) throw e;
      }
    }
  }

  private async messages(tx: SqlRunner, sessionId: string, after: number): Promise<ChatMessageView[]> {
    return (await tx.query(`SELECT seq, sender, body, created_at FROM chat_messages WHERE tenant_id = :tenantId AND session_id = :s AND seq > :a ORDER BY seq LIMIT 200`, { s: sessionId, a: after }))
      .map((m) => ({ seq: num(m.seq), sender: m.sender, body: m.body as string, at: (m.created_at as Date).toISOString() }));
  }

  /** The visitor's own chat, found by its id and secret token. Anything else looks the same as "no such chat". */
  private async mine(tx: SqlRunner, id: string, token: string | undefined): Promise<Row> {
    const [s] = await tx.query(`SELECT s.*, u.display_name AS agent_name FROM chat_sessions s LEFT JOIN users u ON u.tenant_id = :tenantId AND u.id = s.agent_id WHERE s.tenant_id = :tenantId AND s.id = :id`, { id });
    if (!s || !sameToken(token, s.token_hash as string)) throw new NotFoundException('Chat not found');
    return s;
  }

  async visitorRead(slug: string, id: string, token: string | undefined, after: number): Promise<ChatThread> {
    const t = await this.tenantOf(slug);
    return this.db.withTenant(t.id, async (tx) => {
      const s = await this.mine(tx, id, token);
      return { status: s.status, agentName: s.agent_name ?? null, rated: s.rating !== null, messages: await this.messages(tx, id, after) };
    });
  }

  async visitorSend(slug: string, id: string, token: string | undefined, dto: MessageDto): Promise<void> {
    const t = await this.tenantOf(slug);
    await this.db.withTenant(t.id, async (tx) => {
      const s = await this.mine(tx, id, token);
      if (s.status === 'closed') throw new ConflictException('This chat has ended');
      await this.add(tx, id, 'visitor', null, textOf(dto.body));
      await tx.execute(`UPDATE chat_sessions SET last_visitor_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND id = :id`, { id });
    });
  }

  /** The visitor ends the chat (or, after the agent ended it, only rates it). A rating is kept once. */
  async visitorClose(slug: string, id: string, token: string | undefined, dto: CloseChatDto): Promise<void> {
    const t = await this.tenantOf(slug);
    await this.db.withTenant(t.id, async (tx) => {
      const s = await this.mine(tx, id, token);
      if (s.status !== 'closed') {
        await tx.execute(`UPDATE chat_sessions SET status = 'closed', closed_at = UTC_TIMESTAMP(3), closed_by = 'visitor' WHERE tenant_id = :tenantId AND id = :id AND status <> 'closed'`, { id });
        await this.add(tx, id, 'system', null, 'The visitor ended the chat');
      }
      if (dto.rating && s.rating === null) {
        await tx.execute(`UPDATE chat_sessions SET rating = :r, rating_comment = :c WHERE tenant_id = :tenantId AND id = :id AND rating IS NULL`, { id, r: dto.rating, c: dto.comment ? clean(dto.comment).slice(0, 300) || null : null });
      }
    });
  }

  // ---------------------------------------------------------------- the agent

  /**
   * What the agent's inbox shows. Asking also marks the agent as online, closes chats nobody came back to, and gives the oldest waiting
   * chat to the agent who has the fewest chats open (when this is that agent and they have room), so the work spreads out.
   */
  inbox(actor: AuthUser): Promise<ChatInbox> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const s = await this.settings(tx);
      await tx.execute(`INSERT INTO chat_agents (tenant_id, user_id, last_seen_at) VALUES (:tenantId, :u, UTC_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE last_seen_at = UTC_TIMESTAMP(3)`, { u: actor.userId });
      await tx.execute(`UPDATE chat_sessions SET status = 'closed', closed_at = UTC_TIMESTAMP(3), closed_by = 'timeout' WHERE tenant_id = :tenantId AND status = 'waiting' AND created_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${WAITING_TIMEOUT_HOURS} HOUR)`);
      await tx.execute(`UPDATE chat_sessions SET status = 'closed', closed_at = UTC_TIMESTAMP(3), closed_by = 'timeout'
        WHERE tenant_id = :tenantId AND status = 'active' AND GREATEST(COALESCE(last_visitor_at, created_at), COALESCE(last_agent_at, created_at)) < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${IDLE_MINUTES} MINUTE)`);
      if (s.enabled) await this.autoAssign(tx, actor.userId, s.maxChatsPerAgent);

      const waiting = await tx.query(
        `SELECT s.id, s.visitor_name, s.page_url, s.created_at, (SELECT body FROM chat_messages m WHERE m.tenant_id = :tenantId AND m.session_id = s.id AND m.sender = 'visitor' ORDER BY seq DESC LIMIT 1) AS preview
           FROM chat_sessions s WHERE s.tenant_id = :tenantId AND s.status = 'waiting' ORDER BY s.created_at LIMIT 100`);
      const mine = await tx.query(
        `SELECT s.id, s.visitor_name, s.page_url, s.created_at, s.last_visitor_at, s.last_agent_at, s.first_reply_at,
                (SELECT body FROM chat_messages m WHERE m.tenant_id = :tenantId AND m.session_id = s.id AND m.sender <> 'system' ORDER BY seq DESC LIMIT 1) AS preview
           FROM chat_sessions s WHERE s.tenant_id = :tenantId AND s.status = 'active' AND s.agent_id = :u ORDER BY s.created_at`, { u: actor.userId });
      const item = (r: Row, status: 'waiting' | 'active'): ChatInboxItem => ({
        id: r.id as string, visitorName: r.visitor_name as string, pageUrl: (r.page_url as string) ?? null, status, startedAt: (r.created_at as Date).toISOString(), preview: ((r.preview as string) ?? '').slice(0, 120),
        needsReply: status === 'waiting' || (!!r.last_visitor_at && (!r.last_agent_at || (r.last_visitor_at as Date) > (r.last_agent_at as Date))),
        overSla: !r.first_reply_at && Date.now() - (r.created_at as Date).getTime() > s.firstReplySeconds * 1000,
      });
      return { enabled: s.enabled, maxChats: s.maxChatsPerAgent, firstReplySeconds: s.firstReplySeconds, waiting: waiting.map((r) => item(r, 'waiting')), mine: mine.map((r) => item(r, 'active')), canned: await this.canned(tx) };
    });
  }

  /** Gives the oldest waiting chat to this agent when they are online, have room, and nobody online has fewer chats open. */
  private async autoAssign(tx: SqlRunner, me: string, max: number): Promise<void> {
    const counts = await tx.query(
      `SELECT a.user_id, (SELECT COUNT(*) FROM chat_sessions s WHERE s.tenant_id = :tenantId AND s.agent_id = a.user_id AND s.status = 'active') AS n
         FROM chat_agents a WHERE a.tenant_id = :tenantId AND a.last_seen_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${ONLINE_SECONDS} SECOND)`);
    const mine = counts.find((c) => c.user_id === me);
    if (!mine || num(mine.n) >= max || counts.some((c) => num(c.n) < num(mine.n))) return;
    const [next] = await tx.query(`SELECT id FROM chat_sessions WHERE tenant_id = :tenantId AND status = 'waiting' ORDER BY created_at LIMIT 1`);
    if (next) await this.claim(tx, next.id as string, me);
  }

  private async claim(tx: SqlRunner, id: string, me: string): Promise<boolean> {
    const r = await tx.execute(`UPDATE chat_sessions SET status = 'active', agent_id = :u, assigned_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND id = :id AND status = 'waiting'`, { id, u: me });
    if (r.affectedRows !== 1) return false;
    const [a] = await tx.query(`SELECT display_name FROM users WHERE tenant_id = :tenantId AND id = :u`, { u: me });
    await this.add(tx, id, 'system', null, `${(a?.display_name as string) ?? 'An agent'} joined the chat`);
    return true;
  }

  take(actor: AuthUser, id: string): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const s = await this.settings(tx);
      const [{ n }] = await tx.query(`SELECT COUNT(*) AS n FROM chat_sessions WHERE tenant_id = :tenantId AND status = 'active' AND agent_id = :u`, { u: actor.userId });
      if (num(n) >= s.maxChatsPerAgent) throw new ConflictException(`You already have ${num(n)} chats open. Close one first.`);
      if (!(await this.claim(tx, id, actor.userId))) throw new ConflictException('Someone else has taken this chat');
    });
  }

  /** A chat is the agent's own, or a supervisor's to read. */
  private async owned(tx: SqlRunner, actor: AuthUser, id: string, forWriting: boolean): Promise<Row> {
    const [s] = await tx.query(`SELECT s.*, u.display_name AS agent_name FROM chat_sessions s LEFT JOIN users u ON u.tenant_id = :tenantId AND u.id = s.agent_id WHERE s.tenant_id = :tenantId AND s.id = :id`, { id });
    if (!s) throw new NotFoundException('Chat not found');
    const own = s.agent_id === actor.userId;
    if (!own && (forWriting || !actor.permissions.has('transcripts:read_all'))) throw new NotFoundException('Chat not found');
    return s;
  }

  agentRead(actor: AuthUser, id: string, after: number): Promise<ChatThread> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const s = await this.owned(tx, actor, id, false);
      return { status: s.status, agentName: s.agent_name ?? null, rated: s.rating !== null, visitorName: s.visitor_name, pageUrl: s.page_url ?? null, visitorContact: s.visitor_contact ?? null, rating: s.rating === null ? null : num(s.rating), messages: await this.messages(tx, id, after) };
    });
  }

  agentSend(actor: AuthUser, id: string, dto: MessageDto): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const s = await this.owned(tx, actor, id, true);
      if (s.status !== 'active') throw new ConflictException('This chat has ended');
      await this.add(tx, id, 'agent', actor.userId, textOf(dto.body));
      await tx.execute(`UPDATE chat_sessions SET last_agent_at = UTC_TIMESTAMP(3), first_reply_at = COALESCE(first_reply_at, UTC_TIMESTAMP(3)) WHERE tenant_id = :tenantId AND id = :id`, { id });
    });
  }

  agentClose(actor: AuthUser, id: string): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const s = await this.owned(tx, actor, id, true);
      if (s.status === 'closed') return;
      await tx.execute(`UPDATE chat_sessions SET status = 'closed', closed_at = UTC_TIMESTAMP(3), closed_by = 'agent' WHERE tenant_id = :tenantId AND id = :id`, { id });
      await this.add(tx, id, 'system', null, 'The chat was ended by the agent');
    });
  }

  // ---------------------------------------------------------------- figures

  stats(actor: AuthUser, days: number): Promise<ChatStats> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const s = await this.settings(tx);
      const [t] = await tx.query(
        `SELECT COUNT(*) AS chats, COALESCE(SUM(agent_id IS NOT NULL), 0) AS answered, COALESCE(SUM(status = 'closed' AND agent_id IS NULL), 0) AS unanswered,
                AVG(TIMESTAMPDIFF(SECOND, created_at, first_reply_at)) AS first_reply, COALESCE(SUM(first_reply_at IS NOT NULL AND TIMESTAMPDIFF(SECOND, created_at, first_reply_at) <= :sla), 0) AS within_sla,
                COALESCE(SUM(first_reply_at IS NOT NULL), 0) AS replied, AVG(rating) AS rating, COALESCE(SUM(rating IS NOT NULL), 0) AS rated
           FROM chat_sessions WHERE tenant_id = :tenantId AND created_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL :d DAY)`, { d: days, sla: s.firstReplySeconds });
      const [live] = await tx.query(`SELECT COALESCE(SUM(status = 'waiting'), 0) AS waiting, COALESCE(SUM(status = 'active'), 0) AS active FROM chat_sessions WHERE tenant_id = :tenantId AND status IN ('waiting', 'active')`);
      const agents = await tx.query(
        `SELECT s.agent_id, u.display_name, COUNT(*) AS chats, AVG(TIMESTAMPDIFF(SECOND, s.created_at, s.first_reply_at)) AS first_reply, AVG(s.rating) AS rating
           FROM chat_sessions s JOIN users u ON u.tenant_id = :tenantId AND u.id = s.agent_id
          WHERE s.tenant_id = :tenantId AND s.agent_id IS NOT NULL AND s.created_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL :d DAY) GROUP BY s.agent_id, u.display_name ORDER BY chats DESC`, { d: days });
      const round = (v: unknown, p = 0) => (v === null || v === undefined ? null : Math.round(Number(v) * 10 ** p) / 10 ** p);
      return {
        days, chats: num(t.chats), answered: num(t.answered), unanswered: num(t.unanswered), waitingNow: num(live.waiting), activeNow: num(live.active),
        averageFirstReplySeconds: round(t.first_reply), slaMetPercent: num(t.replied) ? Math.round((num(t.within_sla) / num(t.replied)) * 100) : null, firstReplySeconds: s.firstReplySeconds,
        averageRating: round(t.rating, 1), rated: num(t.rated),
        agents: agents.map((a) => ({ userId: a.agent_id as string, name: a.display_name as string, chats: num(a.chats), averageFirstReplySeconds: round(a.first_reply), averageRating: round(a.rating, 1) })),
      };
    });
  }
}

/** What a visitor's browser calls. No sign-in: the company is named by its short id, and a chat by its own secret token. */
@ApiTags('chat')
@Controller({ path: 'public/chat', version: '1' })
export class PublicChatController {
  constructor(private readonly svc: ChatService) {}

  @Public() @Get('config') @Throttle({ default: { limit: 60, ttl: 60_000 } })
  config(@Query('c') c = '') { return this.svc.config(c.toLowerCase()); }

  @Public() @Post('start') @HttpCode(200) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  start(@Body() dto: StartChatDto) { return this.svc.start({ ...dto, c: dto.c.toLowerCase() }); }

  @Public() @Get(':id/messages') @Throttle({ default: { limit: 120, ttl: 60_000 } })
  read(@Param('id', ParseUUIDPipe) id: string, @Query('c') c = '', @Query('after') after = '0', @Headers('x-chat-token') token?: string) {
    return this.svc.visitorRead(c.toLowerCase(), id, token, Math.max(0, parseInt(after, 10) || 0));
  }

  @Public() @Post(':id/messages') @HttpCode(204) @Throttle({ default: { limit: 40, ttl: 60_000 } })
  send(@Param('id', ParseUUIDPipe) id: string, @Query('c') c = '', @Body() dto: MessageDto, @Headers('x-chat-token') token?: string) {
    return this.svc.visitorSend(c.toLowerCase(), id, token, dto);
  }

  @Public() @Post(':id/close') @HttpCode(204) @Throttle({ default: { limit: 20, ttl: 60_000 } })
  close(@Param('id', ParseUUIDPipe) id: string, @Query('c') c = '', @Body() dto: CloseChatDto, @Headers('x-chat-token') token?: string) {
    return this.svc.visitorClose(c.toLowerCase(), id, token, dto);
  }
}

@ApiTags('chat')
@ApiBearerAuth()
@Controller({ path: 'chat', version: '1' })
export class ChatController {
  constructor(private readonly svc: ChatService) {}

  @Get('inbox') @Throttle({ default: { limit: 120, ttl: 60_000 } }) @RequirePermissions('calls:make')
  inbox(@CurrentUser() u: AuthUser) { return this.svc.inbox(u); }

  @Post('sessions/:id/take') @HttpCode(204) @RequirePermissions('calls:make')
  take(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.take(u, id); }

  @Get('sessions/:id/messages') @Throttle({ default: { limit: 180, ttl: 60_000 } }) @RequirePermissions('calls:make')
  read(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('after') after = '0') { return this.svc.agentRead(u, id, Math.max(0, parseInt(after, 10) || 0)); }

  @Post('sessions/:id/messages') @HttpCode(204) @RequirePermissions('calls:make')
  send(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MessageDto) { return this.svc.agentSend(u, id, dto); }

  @Post('sessions/:id/close') @HttpCode(204) @RequirePermissions('calls:make')
  close(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.agentClose(u, id); }

  @Get('settings') @RequirePermissions('calls:make')
  settings(@CurrentUser() u: AuthUser) { return this.svc.getSettings(u); }

  @Put('settings') @RequirePermissions('tenant:manage')
  saveSettings(@CurrentUser() u: AuthUser, @Body() dto: SettingsDto, @ReqContext() ctx: RequestContext) { return this.svc.saveSettings(u, dto, ctx); }

  /** The ready-made replies alone: reading them does not make anyone an online agent, as the inbox does. */
  @Get('canned') @RequirePermissions('calls:make')
  readCanned(@CurrentUser() u: AuthUser) { return this.svc.listCanned(u); }

  @Put('canned') @RequirePermissions('tenant:manage')
  canned(@CurrentUser() u: AuthUser, @Body() dto: CannedDto, @ReqContext() ctx: RequestContext) { return this.svc.saveCanned(u, dto, ctx); }

  @Get('stats') @RequirePermissions('calls:monitor')
  stats(@CurrentUser() u: AuthUser, @Query('days') days = '7') {
    const d = parseInt(days, 10);
    if (!Number.isInteger(d) || d < 1 || d > KEEP_DAYS) throw new BadRequestException(`days must be 1 to ${KEEP_DAYS}`);
    return this.svc.stats(u, d);
  }
}
