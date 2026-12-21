import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { BadRequestException, Body, ConflictException, Controller, Get, Headers, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { ChatBotNode, ChatCanned, ChatInbox, ChatInboxItem, ChatMessageView, ChatSettings, ChatStats, ChatThread, PublicChatConfig } from '@dialer/shared-types';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsObject, IsOptional, IsString, Length, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { localHhmm } from '../agent/agent';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, Public, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { Database, newId, Row, SqlRunner } from '../database/database';
import { BotRow, checkUpload, cleanContext, MAX_BOT_DEPTH, MAX_BOT_NODES, MAX_FILE_BYTES, MAX_FILES_PER_CHAT, matchOption, WANTS_AGENT } from './chat-extras';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const ONLINE_SECONDS = 20; // an agent counts as online this long after their inbox last asked
const MAX_WAITING = 200;
const KEEP_DAYS = 90;
const WAITING_TIMEOUT_HOURS = 6;
const TYPING_SECONDS = 6; // "is typing" is shown this long after the last key
const WARN_SECONDS = 120; // the visitor is told this long before a silent chat ends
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
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) pageTitle?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) referrer?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) language?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() context?: Record<string, string>;
}
export class ChooseDto { @ApiProperty() @IsString() @Length(36, 36) nodeId: string }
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
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(3600) escalateSeconds?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() botEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() callbackEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(5) @Max(240) idleMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() selectorEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(240) hideChatMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() callFirst?: boolean;
}
export class BotNodeDto {
  @ApiProperty() @IsString() @Length(1, 80) label: string;
  @ApiProperty() @IsString() @Length(1, 1000) reply: string;
  @ApiProperty() @IsBoolean() handoff: boolean;
  @ApiProperty({ type: () => [BotNodeDto] }) @IsArray() @ArrayMaxSize(12) @ValidateNested({ each: true }) @Type(() => BotNodeDto) children: BotNodeDto[];
}
export class BotDto { @ApiProperty({ type: [BotNodeDto] }) @IsArray() @ArrayMaxSize(12) @ValidateNested({ each: true }) @Type(() => BotNodeDto) items: BotNodeDto[] }
export class CannedItemDto {
  @ApiProperty() @IsString() @Length(2, 60) title: string;
  @ApiProperty() @IsString() @Length(2, 500) body: string;
}
export class CannedDto { @ApiProperty({ type: [CannedItemDto] }) @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => CannedItemDto) items: CannedItemDto[] }

const DEFAULTS: ChatSettings = {
  enabled: false, welcomeMessage: 'Hello! How can we help you?', hoursStart: null, hoursEnd: null, firstReplySeconds: 60, maxChatsPerAgent: 3, escalateSeconds: 0, botEnabled: false, callbackEnabled: false, idleMinutes: 60, selectorEnabled: false, hideChatMinutes: 0, callFirst: false,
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
      firstReplySeconds: num(r.first_reply_seconds), maxChatsPerAgent: num(r.max_chats_per_agent), escalateSeconds: num(r.escalate_seconds), botEnabled: !!r.bot_enabled, callbackEnabled: !!r.callback_enabled, idleMinutes: num(r.idle_minutes),
      selectorEnabled: !!r.selector_enabled, hideChatMinutes: num(r.hide_chat_minutes), callFirst: !!r.call_first,
    };
  }

  getSettings(actor: AuthUser): Promise<ChatSettings> { return this.db.withTenant(actor.tenantId, (tx) => this.settings(tx)); }

  saveSettings(actor: AuthUser, dto: SettingsDto, ctx: RequestContext): Promise<ChatSettings> {
    if (!!dto.hoursStart !== !!dto.hoursEnd) throw new BadRequestException('Give both the start and the end of the hours, or neither');
    if (dto.hoursStart && dto.hoursEnd && dto.hoursStart >= dto.hoursEnd) throw new BadRequestException('The hours must end after they start');
    if (dto.escalateSeconds !== undefined && dto.escalateSeconds !== 0 && dto.escalateSeconds < 30) throw new BadRequestException('Passing a chat back needs at least 30 seconds, or 0 to switch it off');
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const before = await this.settings(tx); // what a request that leaves these out keeps
      const escalateSeconds = dto.escalateSeconds ?? before.escalateSeconds;
      const botEnabled = dto.botEnabled ?? before.botEnabled;
      if (botEnabled && !(await this.botRows(tx)).length) throw new BadRequestException('Add the bot\'s options first, then switch it on');
      const callbackEnabled = dto.callbackEnabled ?? before.callbackEnabled;
      const idleMinutes = dto.idleMinutes ?? before.idleMinutes;
      const selectorEnabled = dto.selectorEnabled ?? before.selectorEnabled;
      const hideChatMinutes = dto.hideChatMinutes ?? before.hideChatMinutes;
      const callFirst = dto.callFirst ?? before.callFirst;
      if (selectorEnabled && !callbackEnabled && hideChatMinutes > 0) throw new BadRequestException('Hiding chat when the wait is long needs call requests to be switched on, so visitors still have a way to reach you');
      await tx.execute(
        `INSERT INTO chat_settings (tenant_id, enabled, welcome_message, offline_message, hours_start, hours_end, first_reply_seconds, max_chats_per_agent, escalate_seconds, bot_enabled, callback_enabled, idle_minutes, selector_enabled, hide_chat_minutes, call_first)
         VALUES (:tenantId, :e, :w, :o, :hs, :he, :f, :m, :es, :bo, :cb, :im, :se, :hc, :cf)
         ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), welcome_message = VALUES(welcome_message), offline_message = VALUES(offline_message), hours_start = VALUES(hours_start),
           hours_end = VALUES(hours_end), first_reply_seconds = VALUES(first_reply_seconds), max_chats_per_agent = VALUES(max_chats_per_agent),
           escalate_seconds = VALUES(escalate_seconds), bot_enabled = VALUES(bot_enabled), callback_enabled = VALUES(callback_enabled), idle_minutes = VALUES(idle_minutes),
           selector_enabled = VALUES(selector_enabled), hide_chat_minutes = VALUES(hide_chat_minutes), call_first = VALUES(call_first)`,
        { e: dto.enabled ? 1 : 0, w: clean(dto.welcomeMessage), o: clean(dto.offlineMessage), hs: dto.hoursStart, he: dto.hoursEnd, f: dto.firstReplySeconds, m: dto.maxChatsPerAgent, es: escalateSeconds, bo: botEnabled ? 1 : 0, cb: callbackEnabled ? 1 : 0, im: idleMinutes, se: selectorEnabled ? 1 : 0, hc: hideChatMinutes, cf: callFirst ? 1 : 0 });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'chat.settings_saved', entityType: 'chat', entityId: actor.tenantId, metadata: { enabled: dto.enabled, bot: botEnabled, escalateSeconds, callbackEnabled, idleMinutes, selectorEnabled, hideChatMinutes, callFirst } }, ctx);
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

  // ---------------------------------------------------------------- the bot's menu

  private botRows(tx: SqlRunner): Promise<BotRow[]> {
    return tx.query(`SELECT id, parent_id, label, reply, handoff, sort_order FROM chat_bot_nodes WHERE tenant_id = :tenantId ORDER BY sort_order`) as Promise<BotRow[]>;
  }

  private static tree(rows: BotRow[], parent: string | null): ChatBotNode[] {
    return rows.filter((r) => (r.parent_id ?? null) === parent).map((r) => ({ label: r.label, reply: r.reply, handoff: !!r.handoff, children: ChatService.tree(rows, r.id) }));
  }

  getBot(actor: AuthUser): Promise<ChatBotNode[]> { return this.db.withTenant(actor.tenantId, async (tx) => ChatService.tree(await this.botRows(tx), null)); }

  saveBot(actor: AuthUser, dto: BotDto, ctx: RequestContext): Promise<ChatBotNode[]> {
    let total = 0;
    const check = (items: BotNodeDto[], depth: number) => {
      const seen = new Set<string>();
      for (const i of items) {
        total += 1;
        const key = i.label.trim().toLowerCase();
        if (!key || !i.reply.trim()) throw new BadRequestException('Every option needs a name and a reply');
        if (seen.has(key)) throw new BadRequestException(`Two options on the same level are both called "${i.label.trim()}"`);
        seen.add(key);
        if (i.children.length && (i.handoff || depth >= MAX_BOT_DEPTH)) throw new BadRequestException(i.handoff ? 'An option that passes the chat to an agent cannot have options under it' : `The menu can go ${MAX_BOT_DEPTH} levels deep`);
        check(i.children, depth + 1);
      }
    };
    check(dto.items, 1);
    if (total > MAX_BOT_NODES) throw new BadRequestException(`The bot can have ${MAX_BOT_NODES} options in all`);
    return this.db.withTenant(actor.tenantId, async (tx) => {
      await tx.execute(`DELETE FROM chat_bot_nodes WHERE tenant_id = :tenantId`);
      let order = 0;
      const put = async (items: BotNodeDto[], parent: string | null) => {
        for (const i of items) {
          const id = newId();
          await tx.execute(`INSERT INTO chat_bot_nodes (id, tenant_id, parent_id, label, reply, handoff, sort_order) VALUES (:id, :tenantId, :p, :l, :r, :h, :o)`, { id, p: parent, l: clean(i.label), r: clean(i.reply), h: i.handoff ? 1 : 0, o: (order += 10) });
          await put(i.children, id);
        }
      };
      await put(dto.items, null);
      if (!dto.items.length) await tx.execute(`UPDATE chat_settings SET bot_enabled = 0 WHERE tenant_id = :tenantId`);
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'chat.bot_saved', entityType: 'chat', entityId: actor.tenantId, metadata: { options: total } }, ctx);
      return ChatService.tree(await this.botRows(tx), null);
    });
  }

  /** What the visitor can pick now: the options under the place the bot is at, or the main menu. */
  private async options(tx: SqlRunner, at: string | null): Promise<{ id: string; label: string; reply: string; handoff: boolean }[]> {
    const rows = await tx.query(`SELECT id, label, reply, handoff FROM chat_bot_nodes WHERE tenant_id = :tenantId AND ${at ? 'parent_id = :p' : 'parent_id IS NULL'} ORDER BY sort_order`, { p: at });
    return rows.map((r) => ({ id: r.id as string, label: r.label as string, reply: r.reply as string, handoff: !!r.handoff }));
  }

  /** The bot shows an option's reply, then what is under it (or the main menu again), or passes the chat to an agent. */
  private async botSay(tx: SqlRunner, sessionId: string, node: { id: string; reply: string; handoff: boolean }): Promise<void> {
    await this.add(tx, sessionId, 'bot', null, node.reply);
    if (node.handoff) return this.handoff(tx, sessionId);
    const below = await this.options(tx, node.id);
    await tx.execute(`UPDATE chat_sessions SET bot_node = :n WHERE tenant_id = :tenantId AND id = :id`, { id: sessionId, n: below.length ? node.id : null });
  }

  /** What the visitor typed to the bot: a person is asked for, the menu again, an option by name, or something it does not know. */
  private async botHear(tx: SqlRunner, sessionId: string, at: string | null, text: string, first: boolean): Promise<void> {
    if (WANTS_AGENT.test(text)) return this.handoff(tx, sessionId);
    if (/^\s*(menu|main menu|start over)\s*[.!]?\s*$/i.test(text)) {
      await tx.execute(`UPDATE chat_sessions SET bot_node = NULL WHERE tenant_id = :tenantId AND id = :id`, { id: sessionId });
      return this.add(tx, sessionId, 'bot', null, 'Here is the main menu. Choose what you need help with.');
    }
    const hit = matchOption(text, await this.options(tx, at));
    if (hit) return this.botSay(tx, sessionId, hit);
    await this.add(tx, sessionId, 'bot', null, first
      ? 'Hello! Choose what you need help with below. You can also write "agent" to talk to a person.'
      : 'I did not understand that. Please choose one of the options below, write "menu" for the main menu, or write "agent" to talk to a person.');
  }

  /** The chat goes to the agents' queue. */
  private async handoff(tx: SqlRunner, sessionId: string): Promise<void> {
    const r = await tx.execute(`UPDATE chat_sessions SET status = 'waiting', bot_node = NULL WHERE tenant_id = :tenantId AND id = :id AND status = 'bot'`, { id: sessionId });
    if (r.affectedRows !== 1) return;
    const s = await this.settings(tx);
    await this.add(tx, sessionId, 'system', null, (await this.online(tx, s)) ? 'You are being connected to an agent. Please wait.' : s.offlineMessage);
  }

  async visitorChoose(slug: string, id: string, token: string | undefined, nodeId: string): Promise<void> {
    const t = await this.tenantOf(slug);
    await this.db.withTenant(t.id, async (tx) => {
      const s = await this.mine(tx, id, token);
      if (s.status !== 'bot') throw new ConflictException('The bot is not answering this chat');
      const hit = (await this.options(tx, (s.bot_node as string) ?? null)).find((o) => o.id === nodeId);
      if (!hit) throw new NotFoundException('That option is not available now');
      await this.add(tx, id, 'visitor', null, hit.label);
      await tx.execute(`UPDATE chat_sessions SET last_visitor_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND id = :id`, { id });
      await this.botSay(tx, id, hit);
    });
  }

  async visitorAskForAgent(slug: string, id: string, token: string | undefined): Promise<void> {
    const t = await this.tenantOf(slug);
    await this.db.withTenant(t.id, async (tx) => {
      const s = await this.mine(tx, id, token);
      if (s.status !== 'bot') return;
      await this.add(tx, id, 'visitor', null, 'Talk to an agent');
      await this.handoff(tx, id);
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

  /**
   * What the channel selector shows: how long a visitor who chats now is likely to wait, and which ways to reach the company to offer.
   * The wait is an estimate: nobody ahead of you when an agent has room, else the queue shared out among the agents who are in, at the
   * time chats have taken lately.
   */
  private async selector(tx: SqlRunner, s: ChatSettings): Promise<NonNullable<Extract<PublicChatConfig, { enabled: true }>['selector']>> {
    const online = await this.online(tx, s);
    let wait: number | null = null;
    if (online) {
      const agents = await tx.query(
        `SELECT a.user_id, (SELECT COUNT(*) FROM chat_sessions c WHERE c.tenant_id = :tenantId AND c.agent_id = a.user_id AND c.status = 'active') AS open_chats
           FROM chat_agents a WHERE a.tenant_id = :tenantId AND a.last_seen_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${ONLINE_SECONDS} SECOND)`);
      const free = agents.reduce((n, a) => n + Math.max(0, s.maxChatsPerAgent - num(a.open_chats)), 0);
      const [{ n: waiting }] = await tx.query(`SELECT COUNT(*) AS n FROM chat_sessions WHERE tenant_id = :tenantId AND status = 'waiting'`);
      const [len] = await tx.query(
        `SELECT AVG(TIMESTAMPDIFF(SECOND, assigned_at, closed_at)) AS secs FROM chat_sessions
          WHERE tenant_id = :tenantId AND status = 'closed' AND assigned_at IS NOT NULL AND closed_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 7 DAY)`);
      const minutesEach = Math.min(30, Math.max(2, Math.round(num(len?.secs) / 60) || 5));
      wait = num(waiting) < free ? 0 : Math.ceil(((num(waiting) - free + 1) * minutesEach) / Math.max(1, agents.length));
    }
    const chat = !(online && s.hideChatMinutes > 0 && wait! > s.hideChatMinutes && s.callbackEnabled);
    const order: ('chat' | 'call')[] = s.callFirst ? ['call', 'chat'] : ['chat', 'call'];
    return { waitMinutes: wait, channels: order.filter((c) => (c === 'chat' ? chat : s.callbackEnabled)) };
  }

  async tenantOf(slug: string) {
    const t = await this.db.resolveTenant({ slug });
    if (!t || t.status !== 'active') throw new NotFoundException('Chat is not available');
    return t;
  }

  async config(slug: string): Promise<PublicChatConfig> {
    const t = await this.tenantOf(slug);
    return this.db.withTenant(t.id, async (tx) => {
      const s = await this.settings(tx);
      return s.enabled ? { enabled: true, online: await this.online(tx, s), company: t.name, welcome: s.welcomeMessage, offlineMessage: s.offlineMessage, callback: s.callbackEnabled, ...(s.selectorEnabled ? { selector: await this.selector(tx, s) } : {}) } : { enabled: false };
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
      const bot = s.botEnabled && (await this.options(tx, null)).length > 0;
      const context = cleanContext(dto.context);
      const text = (v: string | undefined, n: number) => (v ? clean(v).slice(0, n) || null : null);
      await tx.execute(
        `INSERT INTO chat_sessions (id, tenant_id, token_hash, visitor_name, visitor_contact, page_url, page_title, referrer, visitor_language, site_context, status, last_visitor_at)
         VALUES (:id, :tenantId, :h, :n, :c, :p, :pt, :rf, :lg, :cx, :st, UTC_TIMESTAMP(3))`,
        { id, h: hashOf(token), n: name.slice(0, 100), c: text(dto.contact, 100), p: dto.pageUrl ? dto.pageUrl.slice(0, 300) : null, pt: text(dto.pageTitle, 200), rf: text(dto.referrer, 300), lg: text(dto.language, 20), cx: context ? JSON.stringify(context) : null, st: bot ? 'bot' : 'waiting' });
      await this.add(tx, id, 'visitor', null, message);
      const online = await this.online(tx, s);
      if (bot) await this.botHear(tx, id, null, message, true);
      else if (!online) await this.add(tx, id, 'system', null, s.offlineMessage);
      return { sessionId: id, token, online };
    });
  }

  /** Writes a message with the next number of the chat. */
  private async add(tx: SqlRunner, sessionId: string, sender: 'visitor' | 'agent' | 'system' | 'bot', userId: string | null, body: string, fileId: string | null = null): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await tx.execute(
          `INSERT INTO chat_messages (tenant_id, session_id, seq, sender, user_id, body, file_id)
           SELECT :tenantId, :s, COALESCE(MAX(seq), 0) + 1, :sender, :u, :b, :f FROM chat_messages WHERE tenant_id = :tenantId AND session_id = :s`, { s: sessionId, sender, u: userId, b: body, f: fileId });
        return;
      } catch (e) {
        // two messages written at the same moment picked the same number: the second one takes the next
        if ((e as { code?: string }).code !== 'ER_DUP_ENTRY' || attempt >= 3) throw e;
      }
    }
  }

  private async messages(tx: SqlRunner, sessionId: string, after: number): Promise<ChatMessageView[]> {
    return (await tx.query(
      `SELECT m.seq, m.sender, m.body, m.created_at, m.file_id, f.name AS file_name, f.size AS file_size
         FROM chat_messages m LEFT JOIN chat_files f ON f.tenant_id = :tenantId AND f.id = m.file_id
        WHERE m.tenant_id = :tenantId AND m.session_id = :s AND m.seq > :a ORDER BY m.seq LIMIT 200`, { s: sessionId, a: after }))
      .map((m) => ({ seq: num(m.seq), sender: m.sender, body: m.body as string, at: (m.created_at as Date).toISOString(), ...(m.file_id ? { file: { id: m.file_id as string, name: m.file_name as string, size: num(m.file_size) } } : {}) }));
  }

  /** The visitor's own chat, found by its id and secret token. Anything else looks the same as "no such chat". */
  async mine(tx: SqlRunner, id: string, token: string | undefined): Promise<Row> {
    const [s] = await tx.query(`SELECT s.*, u.display_name AS agent_name FROM chat_sessions s LEFT JOIN users u ON u.tenant_id = :tenantId AND u.id = s.agent_id WHERE s.tenant_id = :tenantId AND s.id = :id`, { id });
    if (!s || !sameToken(token, s.token_hash as string)) throw new NotFoundException('Chat not found');
    return s;
  }

  async visitorRead(slug: string, id: string, token: string | undefined, after: number): Promise<ChatThread> {
    const t = await this.tenantOf(slug);
    return this.db.withTenant(t.id, async (tx) => {
      const s = await this.mine(tx, id, token);
      const [co] = s.status === 'active' ? await tx.query(`SELECT status FROM chat_cobrowse WHERE tenant_id = :tenantId AND session_id = :id`, { id }) : [];
      return { status: s.status, agentName: s.agent_name ?? null, rated: s.rating !== null, messages: await this.messages(tx, id, after),
        ...(co ? { cobrowse: co.status as 'asked' | 'on' } : {}),
        ...(s.status === 'active' ? { typing: await this.typingNow(tx, id, 'agent'), ...(await this.endsSoon(tx, s)) } : {}),
        ...(s.status === 'waiting' ? { queue: await this.queue(tx, s) } : {}),
        ...(s.status === 'bot' ? { options: (await this.options(tx, (s.bot_node as string) ?? null)).map((o) => ({ id: o.id, label: o.label })) } : {}) };
    });
  }

  async visitorSend(slug: string, id: string, token: string | undefined, dto: MessageDto): Promise<void> {
    const t = await this.tenantOf(slug);
    await this.db.withTenant(t.id, async (tx) => {
      const s = await this.mine(tx, id, token);
      if (s.status === 'closed') throw new ConflictException('This chat has ended');
      const text = textOf(dto.body);
      await this.add(tx, id, 'visitor', null, text);
      await tx.execute(`UPDATE chat_sessions SET last_visitor_at = UTC_TIMESTAMP(3), visitor_typing_at = NULL WHERE tenant_id = :tenantId AND id = :id`, { id });
      if (s.status === 'bot') await this.botHear(tx, id, (s.bot_node as string) ?? null, text, false);
    });
  }

  async visitorTyping(slug: string, id: string, token: string | undefined): Promise<void> {
    const t = await this.tenantOf(slug);
    await this.db.withTenant(t.id, async (tx) => {
      await this.mine(tx, id, token);
      await tx.execute(`UPDATE chat_sessions SET visitor_typing_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND id = :id AND status = 'active'`, { id });
    });
  }

  agentTyping(actor: AuthUser, id: string): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      await this.owned(tx, actor, id, true);
      await tx.execute(`UPDATE chat_sessions SET agent_typing_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND id = :id AND status = 'active'`, { id });
    });
  }

  /** Whether the other side pressed a key a few seconds ago. The database's clock is used for both ends. */
  private async typingNow(tx: SqlRunner, id: string, who: 'visitor' | 'agent'): Promise<boolean> {
    const [r] = await tx.query(`SELECT ${who}_typing_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${TYPING_SECONDS} SECOND) AS typing FROM chat_sessions WHERE tenant_id = :tenantId AND id = :id`, { id });
    return !!num(r?.typing);
  }

  /** Seconds left before a chat where the agent spoke last and nothing more was said is ended, once that is close. */
  private async endsSoon(tx: SqlRunner, s: Row): Promise<{ endsInSeconds?: number }> {
    const agent = s.last_agent_at as Date | null;
    const visitor = (s.last_visitor_at ?? s.created_at) as Date;
    if (!agent || agent <= visitor) return {};
    const { idleMinutes } = await this.settings(tx);
    // counted on the database's clock, the same one that stamped the message
    const [r] = await tx.query(`SELECT TIMESTAMPDIFF(SECOND, last_agent_at, UTC_TIMESTAMP(3)) AS quiet FROM chat_sessions WHERE tenant_id = :tenantId AND id = :id`, { id: s.id });
    const left = idleMinutes * 60 - num(r.quiet);
    return left <= WARN_SECONDS ? { endsInSeconds: Math.max(0, left) } : {};
  }

  /** The visitor's place in the queue, and how long people answered in the last day had waited. */
  private async queue(tx: SqlRunner, s: Row): Promise<{ position: number; minutes: number | null }> {
    const [p] = await tx.query(`SELECT COUNT(*) AS n FROM chat_sessions WHERE tenant_id = :tenantId AND status = 'waiting' AND created_at <= :c`, { c: s.created_at });
    const [w] = await tx.query(
      `SELECT AVG(TIMESTAMPDIFF(SECOND, created_at, assigned_at)) AS s FROM chat_sessions
        WHERE tenant_id = :tenantId AND assigned_at IS NOT NULL AND created_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 24 HOUR)`);
    return { position: Math.max(1, num(p.n)), minutes: w.s === null || w.s === undefined ? null : Math.max(1, Math.ceil(num(w.s) / 60)) };
  }

  /** A file in a chat. Only the kinds in chat-extras are taken, and each is checked inside, not just by its name. */
  private async storeFile(tx: SqlRunner, sessionId: string, sender: 'visitor' | 'agent', userId: string | null, file: Express.Multer.File | undefined): Promise<void> {
    const named = file ? (/[\u0100-\uffff]/.test(file.originalname) ? file.originalname : Buffer.from(file.originalname, 'latin1').toString('utf8')) : '';
    const { name } = checkUpload(named.includes('\ufffd') ? file!.originalname : named, file?.buffer);
    const [c] = await tx.query(`SELECT COUNT(*) AS n FROM chat_files WHERE tenant_id = :tenantId AND session_id = :s`, { s: sessionId });
    if (num(c.n) >= MAX_FILES_PER_CHAT) throw new ConflictException(`A chat can hold ${MAX_FILES_PER_CHAT} files`);
    const fileId = newId();
    await tx.execute(`INSERT INTO chat_files (id, tenant_id, session_id, sender, name, size, data) VALUES (:id, :tenantId, :s, :sender, :n, :z, :d)`, { id: fileId, s: sessionId, sender, n: name, z: file!.buffer.length, d: file!.buffer });
    await this.add(tx, sessionId, sender, userId, name, fileId);
  }

  async visitorUpload(slug: string, id: string, token: string | undefined, file: Express.Multer.File | undefined): Promise<void> {
    const t = await this.tenantOf(slug);
    await this.db.withTenant(t.id, async (tx) => {
      const s = await this.mine(tx, id, token);
      if (s.status === 'closed') throw new ConflictException('This chat has ended');
      if (s.status === 'bot') throw new ConflictException('Ask for an agent first, then send the file');
      await this.storeFile(tx, id, 'visitor', null, file);
      await tx.execute(`UPDATE chat_sessions SET last_visitor_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND id = :id`, { id });
    });
  }

  agentUpload(actor: AuthUser, id: string, file: Express.Multer.File | undefined): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const s = await this.owned(tx, actor, id, true);
      if (s.status !== 'active') throw new ConflictException('This chat has ended');
      await this.storeFile(tx, id, 'agent', actor.userId, file);
      await tx.execute(`UPDATE chat_sessions SET last_agent_at = UTC_TIMESTAMP(3), first_reply_at = COALESCE(first_reply_at, UTC_TIMESTAMP(3)) WHERE tenant_id = :tenantId AND id = :id`, { id });
    });
  }

  /** The file's bytes, always sent as a download so a browser never runs or shows it. */
  private async sendFile(tx: SqlRunner, sessionId: string, fileId: string, res: Response): Promise<StreamableFile> {
    const [f] = await tx.query(`SELECT name, data FROM chat_files WHERE tenant_id = :tenantId AND session_id = :s AND id = :f`, { s: sessionId, f: fileId });
    if (!f) throw new NotFoundException('File not found');
    res.set({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name as string)}`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
    return new StreamableFile(f.data as Buffer);
  }

  async visitorFile(slug: string, id: string, token: string | undefined, fileId: string, res: Response): Promise<StreamableFile> {
    const t = await this.tenantOf(slug);
    return this.db.withTenant(t.id, async (tx) => { await this.mine(tx, id, token); return this.sendFile(tx, id, fileId, res); });
  }

  agentFile(actor: AuthUser, id: string, fileId: string, res: Response): Promise<StreamableFile> {
    return this.db.withTenant(actor.tenantId, async (tx) => { await this.owned(tx, actor, id, false); return this.sendFile(tx, id, fileId, res); });
  }

  /** The visitor ends the chat (or, after the agent ended it, only rates it). A rating is kept once. */
  async visitorClose(slug: string, id: string, token: string | undefined, dto: CloseChatDto): Promise<void> {
    const t = await this.tenantOf(slug);
    await this.db.withTenant(t.id, async (tx) => {
      const s = await this.mine(tx, id, token);
      if (s.status !== 'closed') {
        await tx.execute(`UPDATE chat_sessions SET status = 'closed', closed_at = UTC_TIMESTAMP(3), closed_by = 'visitor' WHERE tenant_id = :tenantId AND id = :id AND status <> 'closed'`, { id });
        await tx.execute(`DELETE FROM chat_cobrowse WHERE tenant_id = :tenantId AND session_id = :id`, { id });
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
      await tx.execute(`UPDATE chat_sessions SET status = 'closed', closed_at = UTC_TIMESTAMP(3), closed_by = 'timeout' WHERE tenant_id = :tenantId AND status IN ('waiting', 'bot') AND created_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${WAITING_TIMEOUT_HOURS} HOUR)`);
      await tx.execute(`UPDATE chat_sessions SET status = 'closed', closed_at = UTC_TIMESTAMP(3), closed_by = 'timeout'
        WHERE tenant_id = :tenantId AND status = 'active' AND GREATEST(COALESCE(last_visitor_at, created_at), COALESCE(last_agent_at, created_at)) < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${Number(s.idleMinutes) || 60} MINUTE)`);
      await tx.execute(`DELETE FROM chat_cobrowse WHERE tenant_id = :tenantId AND session_id IN (SELECT id FROM chat_sessions WHERE tenant_id = :tenantId AND status = 'closed')`);
      if (s.enabled && s.escalateSeconds > 0) await this.escalate(tx, s.escalateSeconds);
      if (s.enabled) await this.autoAssign(tx, actor.userId, s.maxChatsPerAgent);

      const waiting = await tx.query(
        `SELECT s.id, s.visitor_name, s.page_url, s.created_at, s.escalated_at, (SELECT body FROM chat_messages m WHERE m.tenant_id = :tenantId AND m.session_id = s.id AND m.sender = 'visitor' ORDER BY seq DESC LIMIT 1) AS preview
           FROM chat_sessions s WHERE s.tenant_id = :tenantId AND s.status = 'waiting' ORDER BY (s.escalated_at IS NULL), s.created_at LIMIT 100`);
      const mine = await tx.query(
        `SELECT s.id, s.visitor_name, s.page_url, s.created_at, s.last_visitor_at, s.last_agent_at, s.first_reply_at, s.escalated_at,
                (SELECT body FROM chat_messages m WHERE m.tenant_id = :tenantId AND m.session_id = s.id AND m.sender <> 'system' ORDER BY seq DESC LIMIT 1) AS preview
           FROM chat_sessions s WHERE s.tenant_id = :tenantId AND s.status = 'active' AND s.agent_id = :u ORDER BY s.created_at`, { u: actor.userId });
      const item = (r: Row, status: 'waiting' | 'active'): ChatInboxItem => ({
        id: r.id as string, visitorName: r.visitor_name as string, pageUrl: (r.page_url as string) ?? null, status, startedAt: (r.created_at as Date).toISOString(), preview: ((r.preview as string) ?? '').slice(0, 120),
        needsReply: status === 'waiting' || (!!r.last_visitor_at && (!r.last_agent_at || (r.last_visitor_at as Date) > (r.last_agent_at as Date))),
        overSla: !r.first_reply_at && Date.now() - (r.created_at as Date).getTime() > s.firstReplySeconds * 1000,
        escalated: !!r.escalated_at,
      });
      return { enabled: s.enabled, maxChats: s.maxChatsPerAgent, firstReplySeconds: s.firstReplySeconds, waiting: waiting.map((r) => item(r, 'waiting')), mine: mine.map((r) => item(r, 'active')), canned: await this.canned(tx) };
    });
  }

  /**
   * A chat its agent has not answered within the company's limit goes back to the queue so someone else can take it. It happens once per chat,
   * and the agent who let it wait is not given it again automatically.
   */
  private async escalate(tx: SqlRunner, seconds: number): Promise<void> {
    const late = await tx.query(
      `SELECT id FROM chat_sessions WHERE tenant_id = :tenantId AND status = 'active' AND first_reply_at IS NULL AND escalated_at IS NULL AND assigned_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL :s SECOND) LIMIT 50`, { s: seconds });
    for (const r of late) {
      const u = await tx.execute(`UPDATE chat_sessions SET status = 'waiting', assigned_at = NULL, escalated_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND id = :id AND status = 'active' AND first_reply_at IS NULL`, { id: r.id });
      if (u.affectedRows === 1) await this.add(tx, r.id as string, 'system', null, 'Nobody replied in time, so the chat was passed back to the queue for another agent');
    }
  }

  /** Gives the oldest waiting chat to this agent when they are online, have room, and nobody online has fewer chats open. */
  private async autoAssign(tx: SqlRunner, me: string, max: number): Promise<void> {
    const counts = await tx.query(
      `SELECT a.user_id, (SELECT COUNT(*) FROM chat_sessions s WHERE s.tenant_id = :tenantId AND s.agent_id = a.user_id AND s.status = 'active') AS n
         FROM chat_agents a WHERE a.tenant_id = :tenantId AND a.last_seen_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${ONLINE_SECONDS} SECOND)`);
    const mine = counts.find((c) => c.user_id === me);
    if (!mine || num(mine.n) >= max || counts.some((c) => num(c.n) < num(mine.n))) return;
    const [next] = await tx.query(`SELECT id FROM chat_sessions WHERE tenant_id = :tenantId AND status = 'waiting' AND (escalated_at IS NULL OR agent_id IS NULL OR agent_id <> :me) ORDER BY created_at LIMIT 1`, { me });
    if (next) await this.claim(tx, next.id as string, me);
  }

  private async claim(tx: SqlRunner, id: string, me: string): Promise<boolean> {
    const r = await tx.execute(`UPDATE chat_sessions SET status = 'active', agent_id = :u, assigned_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND id = :id AND status = 'waiting'`, { id, u: me });
    if (r.affectedRows !== 1) return false;
    // whoever takes the chat now has to ask to see the page themselves
    await tx.execute(`DELETE FROM chat_cobrowse WHERE tenant_id = :tenantId AND session_id = :id`, { id });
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
  async owned(tx: SqlRunner, actor: AuthUser, id: string, forWriting: boolean): Promise<Row> {
    const [s] = await tx.query(`SELECT s.*, u.display_name AS agent_name FROM chat_sessions s LEFT JOIN users u ON u.tenant_id = :tenantId AND u.id = s.agent_id WHERE s.tenant_id = :tenantId AND s.id = :id`, { id });
    if (!s) throw new NotFoundException('Chat not found');
    const own = s.agent_id === actor.userId;
    if (!own && (forWriting || !actor.permissions.has('transcripts:read_all'))) throw new NotFoundException('Chat not found');
    return s;
  }

  agentRead(actor: AuthUser, id: string, after: number): Promise<ChatThread> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const s = await this.owned(tx, actor, id, false);
      return { typing: s.status === 'active' && (await this.typingNow(tx, id, 'visitor')), status: s.status, agentName: s.agent_name ?? null, rated: s.rating !== null, visitorName: s.visitor_name, pageUrl: s.page_url ?? null, visitorContact: s.visitor_contact ?? null, rating: s.rating === null ? null : num(s.rating), messages: await this.messages(tx, id, after),
        pageTitle: s.page_title ?? null, referrer: s.referrer ?? null, language: s.visitor_language ?? null, context: s.site_context ? (JSON.parse(s.site_context as string) as Record<string, string>) : {}, escalated: !!s.escalated_at };
    });
  }

  agentSend(actor: AuthUser, id: string, dto: MessageDto): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const s = await this.owned(tx, actor, id, true);
      if (s.status !== 'active') throw new ConflictException('This chat has ended');
      await this.add(tx, id, 'agent', actor.userId, textOf(dto.body));
      await tx.execute(`UPDATE chat_sessions SET agent_typing_at = NULL, last_agent_at = UTC_TIMESTAMP(3), first_reply_at = COALESCE(first_reply_at, UTC_TIMESTAMP(3)) WHERE tenant_id = :tenantId AND id = :id`, { id });
    });
  }

  agentClose(actor: AuthUser, id: string): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const s = await this.owned(tx, actor, id, true);
      if (s.status === 'closed') return;
      await tx.execute(`UPDATE chat_sessions SET status = 'closed', closed_at = UTC_TIMESTAMP(3), closed_by = 'agent' WHERE tenant_id = :tenantId AND id = :id`, { id });
      await tx.execute(`DELETE FROM chat_cobrowse WHERE tenant_id = :tenantId AND session_id = :id`, { id });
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
                COALESCE(SUM(first_reply_at IS NOT NULL), 0) AS replied, AVG(rating) AS rating, COALESCE(SUM(rating IS NOT NULL), 0) AS rated, COALESCE(SUM(escalated_at IS NOT NULL), 0) AS escalated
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
        averageRating: round(t.rating, 1), rated: num(t.rated), escalated: num(t.escalated), escalateSeconds: s.escalateSeconds,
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

  @Public() @Post(':id/typing') @HttpCode(204) @Throttle({ default: { limit: 60, ttl: 60_000 } })
  typing(@Param('id', ParseUUIDPipe) id: string, @Query('c') c = '', @Headers('x-chat-token') token?: string) {
    return this.svc.visitorTyping(c.toLowerCase(), id, token);
  }

  @Public() @Post(':id/choose') @HttpCode(204) @Throttle({ default: { limit: 40, ttl: 60_000 } })
  choose(@Param('id', ParseUUIDPipe) id: string, @Query('c') c = '', @Body() dto: ChooseDto, @Headers('x-chat-token') token?: string) {
    return this.svc.visitorChoose(c.toLowerCase(), id, token, dto.nodeId);
  }

  @Public() @Post(':id/agent') @HttpCode(204) @Throttle({ default: { limit: 20, ttl: 60_000 } })
  askForAgent(@Param('id', ParseUUIDPipe) id: string, @Query('c') c = '', @Headers('x-chat-token') token?: string) {
    return this.svc.visitorAskForAgent(c.toLowerCase(), id, token);
  }

  @Public() @Post(':id/files') @HttpCode(204) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_FILE_BYTES + 1, files: 1, fields: 2, parts: 4 } }))
  upload(@Param('id', ParseUUIDPipe) id: string, @Query('c') c = '', @UploadedFile() file: Express.Multer.File | undefined, @Headers('x-chat-token') token?: string) {
    return this.svc.visitorUpload(c.toLowerCase(), id, token, file);
  }

  @Public() @Get(':id/files/:fileId') @Throttle({ default: { limit: 60, ttl: 60_000 } })
  download(@Param('id', ParseUUIDPipe) id: string, @Param('fileId', ParseUUIDPipe) fileId: string, @Query('c') c = '', @Res({ passthrough: true }) res: Response, @Headers('x-chat-token') token?: string) {
    return this.svc.visitorFile(c.toLowerCase(), id, token, fileId, res);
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

  @Post('sessions/:id/typing') @HttpCode(204) @Throttle({ default: { limit: 90, ttl: 60_000 } }) @RequirePermissions('calls:make')
  typing(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.agentTyping(u, id); }

  @Post('sessions/:id/files') @HttpCode(204) @Throttle({ default: { limit: 20, ttl: 60_000 } }) @RequirePermissions('calls:make')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_FILE_BYTES + 1, files: 1, fields: 2, parts: 4 } }))
  upload(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File | undefined) { return this.svc.agentUpload(u, id, file); }

  @Get('sessions/:id/files/:fileId') @Throttle({ default: { limit: 60, ttl: 60_000 } }) @RequirePermissions('calls:make')
  download(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('fileId', ParseUUIDPipe) fileId: string, @Res({ passthrough: true }) res: Response) { return this.svc.agentFile(u, id, fileId, res); }

  @Get('bot') @RequirePermissions('tenant:manage')
  bot(@CurrentUser() u: AuthUser) { return this.svc.getBot(u); }

  @Put('bot') @RequirePermissions('tenant:manage')
  saveBot(@CurrentUser() u: AuthUser, @Body() dto: BotDto, @ReqContext() ctx: RequestContext) { return this.svc.saveBot(u, dto, ctx); }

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
