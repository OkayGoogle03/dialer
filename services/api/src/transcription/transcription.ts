import { Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, HttpException, Inject, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Put, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PHRASE_CATEGORIES, TRANSCRIPTION_LANGUAGES, type PhraseCategory, type AlertPhraseView, type LiveCallView, type PhraseHit, type TalkMeasures, type TranscriptView, type TranscriptionGrant, type TranscriptionSettingsView, type TranscriptionStatus } from '@dialer/shared-types';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateNested } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { APP_CONFIG, AppConfig } from '../config/env';
import { Database, newId, PlatformDatabase, Row, SqlRunner } from '../database/database';
import { dncKey } from '../leads/eligibility';
import { autoScoreCall } from '../quality/score-call';
import { PlatformAdminGuard } from '../platform/platform.guard';
import { measure, usesPhrase } from './analysis';
import { maskSensitive } from './mask';
import { DeepgramProvider, SpeechToTextError, SpeechToTextProvider } from './provider';
import { TWIN_OF } from './twin';

/** How long a token may be used to OPEN a stream. A stream that is open stays open after it; a reconnect asks for a new one. */
const TOKEN_TTL_SECONDS = 60;
/** A call reported as answered longer ago than this is treated as stale: its end was probably never reported. */
const MAX_CALL_HOURS = 4;
/** Reconnects are normal, endless token requests for one call are not. */
export const MAX_TOKENS_PER_CALL = 40;
export const KEEP_DAYS = 90;
const MAX_LINES_PER_CALL = 3000;
const MAX_PHRASES = 100;
/** A supervisor's screen asks every two seconds; reading one call is written down once in this long. */
const LIVE_AUDIT_MINUTES = 15;
/** What was heard over the call is left out when the speaker's own microphone has words this close to it: it is the same speech. */
const SAME_SPEECH_MS = 1000;

export class LineDto {
  @ApiProperty({ enum: ['agent', 'customer'] }) @IsIn(['agent', 'customer']) speaker: 'agent' | 'customer';
  @ApiProperty() @IsInt() @Min(0) @Max(1_000_000) sequence: number;
  @ApiProperty() @IsInt() @Min(0) @Max(86_400_000) startMs: number;
  @ApiProperty() @IsInt() @Min(0) @Max(86_400_000) endMs: number;
  @ApiProperty() @IsString() @Length(1, 2000) text: string;
}
export class LinesDto {
  @ApiProperty({ type: [LineDto] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => LineDto) lines: LineDto[];
}

export class PhraseDto {
  @ApiProperty() @IsString() @Length(2, 100) phrase: string;
  @ApiProperty({ enum: PHRASE_CATEGORIES, required: false }) @IsOptional() @IsIn([...PHRASE_CATEGORIES]) category?: PhraseCategory;
}

export class TokenDto {
  @ApiProperty() @IsUUID() callId: string;
  @ApiProperty({ enum: [8000, 16000] }) @IsIn([8000, 16000]) sampleRate: 8000 | 16000;
}
export class SettingsDto {
  @ApiProperty() @IsBoolean() enabled: boolean;
  @ApiProperty({ enum: TRANSCRIPTION_LANGUAGES, isArray: true }) @IsArray() @ArrayMinSize(1) @ArrayUnique() @IsIn([...TRANSCRIPTION_LANGUAGES], { each: true }) languages: string[];
}

const languagesOf = (r: Row | undefined) => String(r?.languages ?? 'en,hi').split(',').filter((l) => (TRANSCRIPTION_LANGUAGES as readonly string[]).includes(l));

/**
 * One transcript from the two records of a call between two users, so both show the same text. Each person's words are taken from
 * their own microphone, which is clearer than what the other side heard over the call. What was only heard fills the places the
 * microphone has nothing for, so words are not lost when one device transcribed only part of the call, or none of it.
 * The other record's "agent" is this record's "customer".
 */
export function combine(own: Row[], other: Row[]): Row[] {
  const of = (list: Row[], speaker: string, as: string) => list.filter((r) => r.speaker === speaker).map((r): Row => ({ ...r, speaker: as }));
  const fill = (mic: Row[], heard: Row[]) => [...mic, ...heard.filter((h) => !mic.some((m) =>
    Number(h.start_ms) < Number(m.end_ms) + SAME_SPEECH_MS && Number(h.end_ms) > Number(m.start_ms) - SAME_SPEECH_MS))];
  return [...fill(of(own, 'agent', 'agent'), of(other, 'customer', 'agent')), ...fill(of(other, 'agent', 'customer'), of(own, 'customer', 'customer'))]
    .sort((x, y) => Number(x.start_ms) - Number(y.start_ms));
}

const spoken = (rows: Row[]) => rows.map((r) => ({ speaker: r.speaker as string, startMs: Number(r.start_ms), endMs: Number(r.end_ms) }));
const measuresOf = (r: Row): TalkMeasures => ({ agentTalkMs: Number(r.agent_talk_ms), customerTalkMs: Number(r.customer_talk_ms), silenceCount: Number(r.silence_count), silenceMs: Number(r.silence_ms), overlapCount: Number(r.overlap_count), overlapMs: Number(r.overlap_ms) });

@Injectable()
export class TranscriptionService {
  private readonly provider: SpeechToTextProvider | null;

  constructor(private readonly db: Database, private readonly platformDb: PlatformDatabase, private readonly audit: AuditService, @Inject(APP_CONFIG) config: AppConfig) {
    this.provider = config.stt.apiKey ? new DeepgramProvider(config.stt.apiKey, config.stt.apiUrl) : null;
  }

  private async settings(tx: SqlRunner) {
    const [r] = await tx.query(`SELECT enabled, languages FROM transcription_settings WHERE tenant_id = :tenantId`);
    return { enabled: !!r?.enabled, languages: languagesOf(r) };
  }

  /** Whether the screen should offer transcription at all. */
  status(actor: AuthUser): Promise<TranscriptionStatus> {
    return this.db.withTenant(actor.tenantId, async (tx) => ({ enabled: (await this.settings(tx)).enabled, ready: this.provider !== null }));
  }

  /**
   * A token for the person's own, answered call, for a company that has the feature, when the customer has not refused.
   * "Answered" is what the softphone reported (there are no call server events yet), so the other limits matter too.
   */
  async token(actor: AuthUser, dto: TokenDto, ctx: RequestContext): Promise<TranscriptionGrant> {
    const languages = await this.db.withTenant(actor.tenantId, async (tx) => {
      const s = await this.settings(tx);
      if (!s.enabled) throw new ForbiddenException('Live transcription is not switched on for your company');
      const [call] = await tx.query(
        `SELECT direction, status, from_number, to_number, metadata, ended_at, answered_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${MAX_CALL_HOURS} HOUR) AS stale
           FROM call_sessions WHERE tenant_id = :tenantId AND id = :id AND user_id = :me`, { id: dto.callId, me: actor.userId });
      if (!call) throw new NotFoundException('Call not found');
      if (call.status !== 'answered' || call.ended_at || Number(call.stale) === 1) throw new ConflictException('Transcription is only for a call that is answered and still going on');
      const meta = typeof call.metadata === 'string' ? JSON.parse(call.metadata) : (call.metadata ?? {});
      // the number as the person typed it: the dialled one carries the call server's prefix
      const key = dncKey(String(call.direction === 'inbound' ? call.from_number : (meta.entered ?? call.to_number) ?? ''));
      if (key) {
        const [c] = await tx.query(`SELECT status FROM consents WHERE tenant_id = :tenantId AND phone = :p AND type = 'recording' ORDER BY created_at DESC, id DESC LIMIT 1`, { p: key });
        if (c?.status === 'withdrawn') throw new ForbiddenException('This customer has refused transcription');
      }
      const [{ n }] = await tx.query(`SELECT COUNT(*) AS n FROM audit_logs WHERE tenant_id = :tenantId AND entity_type = 'call_session' AND entity_id = :id AND action = 'transcription.token_issued'`, { id: dto.callId });
      if (Number(n) >= MAX_TOKENS_PER_CALL) throw new HttpException('Too many transcription restarts for this call', 429);
      if (!this.provider) throw new ServiceUnavailableException('Transcription is not set up on the server yet');
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'transcription.token_issued', entityType: 'call_session', entityId: dto.callId }, ctx);
      return s.languages;
    });
    // outside the transaction: no database connection is held while another service answers
    const provider = this.provider!;
    let granted: { token: string; expiresIn: number };
    try { granted = await provider.grant(TOKEN_TTL_SECONDS); } catch (e) {
      if (e instanceof SpeechToTextError) throw new ServiceUnavailableException(e.message);
      throw e;
    }
    return { provider: provider.name, expiresIn: granted.expiresIn, sampleRate: dto.sampleRate, ...provider.stream(granted.token, { languages, sampleRate: dto.sampleRate }) };
  }

  // ---------------------------------------------------------------- saved text
  private async ownCall(tx: SqlRunner, actor: AuthUser, callId: string) {
    const [call] = await tx.query(
      `SELECT direction, from_number, to_number, metadata, answered_at, ended_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 HOUR) AS long_over
         FROM call_sessions WHERE tenant_id = :tenantId AND id = :id AND user_id = :me`, { id: callId, me: actor.userId });
    if (!call) throw new NotFoundException('Call not found');
    return call;
  }

  private async refused(tx: SqlRunner, call: Row) {
    const meta = typeof call.metadata === 'string' ? JSON.parse(call.metadata) : (call.metadata ?? {});
    const key = dncKey(String(call.direction === 'inbound' ? call.from_number : (meta.entered ?? call.to_number) ?? ''));
    if (!key) return false;
    const [c] = await tx.query(`SELECT status FROM consents WHERE tenant_id = :tenantId AND phone = :p AND type = 'recording' ORDER BY created_at DESC, id DESC LIMIT 1`, { p: key });
    return c?.status === 'withdrawn';
  }

  /** Stores finished lines of the person's own answered call. Numbers are masked here; a repeated batch adds nothing. */
  saveLines(actor: AuthUser, callId: string, dto: LinesDto): Promise<{ saved: number; alerts: string[] }> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      if (!(await this.settings(tx)).enabled) throw new ForbiddenException('Live transcription is not switched on for your company');
      const call = await this.ownCall(tx, actor, callId);
      if (!call.answered_at || Number(call.long_over) === 1) throw new ConflictException('Lines can only be added to a call that was answered and has not been over for long');
      if (await this.refused(tx, call)) throw new ForbiddenException('This customer has refused transcription');
      const [{ n }] = await tx.query(`SELECT COUNT(*) AS n FROM call_transcript_lines WHERE tenant_id = :tenantId AND call_session_id = :c`, { c: callId });
      if (Number(n) + dto.lines.length > MAX_LINES_PER_CALL) throw new HttpException('This call has too many transcript lines', 429);
      await tx.execute(`DELETE FROM call_transcript_lines WHERE tenant_id = :tenantId AND created_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${KEEP_DAYS} DAY) LIMIT 500`);
      await tx.execute(`DELETE FROM call_alerts WHERE tenant_id = :tenantId AND created_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${KEEP_DAYS} DAY) LIMIT 500`);
      await tx.execute(`DELETE FROM call_metrics WHERE tenant_id = :tenantId AND updated_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${KEEP_DAYS} DAY) LIMIT 500`);
      const phrases = await tx.query(`SELECT id, phrase FROM alert_phrases WHERE tenant_id = :tenantId AND status = 'active'`);
      const used = new Set<string>();
      let saved = 0;
      for (const l of dto.lines) {
        const r = await tx.execute(
          `INSERT IGNORE INTO call_transcript_lines (id, tenant_id, call_session_id, speaker, sequence, start_ms, end_ms, text) VALUES (:id, :tenantId, :c, :sp, :sq, :s, :e, :t)`,
          { id: newId(), c: callId, sp: l.speaker, sq: l.sequence, s: l.startMs, e: Math.max(l.startMs, l.endMs), t: maskSensitive(l.text).slice(0, 2000) });
        saved += r.affectedRows;
        if (!r.affectedRows) continue;
        for (const p of phrases) {
          if (!usesPhrase(l.text, p.phrase as string)) continue;
          await tx.execute(`INSERT IGNORE INTO call_alerts (id, tenant_id, call_session_id, phrase_id, speaker, start_ms) VALUES (:id, :tenantId, :c, :p, :sp, :s)`,
            { id: newId(), c: callId, p: p.id, sp: l.speaker, s: l.startMs });
          used.add(p.phrase as string);
        }
      }
      if (saved) {
        const m = measure(spoken(await tx.query(`SELECT speaker, start_ms, end_ms FROM call_transcript_lines WHERE tenant_id = :tenantId AND call_session_id = :c`, { c: callId })));
        await tx.execute(
          `INSERT INTO call_metrics (tenant_id, call_session_id, agent_talk_ms, customer_talk_ms, silence_count, silence_ms, overlap_count, overlap_ms) VALUES (:tenantId, :c, :a, :cu, :sc, :sm, :oc, :om)
           ON DUPLICATE KEY UPDATE agent_talk_ms = VALUES(agent_talk_ms), customer_talk_ms = VALUES(customer_talk_ms), silence_count = VALUES(silence_count), silence_ms = VALUES(silence_ms), overlap_count = VALUES(overlap_count), overlap_ms = VALUES(overlap_ms)`,
          { c: callId, a: m.agentTalkMs, cu: m.customerTalkMs, sc: m.silenceCount, sm: m.silenceMs, oc: m.overlapCount, om: m.overlapMs });
      }
      if (saved) await autoScoreCall(tx, callId); // lines that arrive after the call has ended bring its score up to date
      return { saved, alerts: [...used] };
    });
  }

  /** The customer said no during the call: what was already saved of it is removed. */
  deleteLines(actor: AuthUser, callId: string, ctx: RequestContext): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      await this.ownCall(tx, actor, callId);
      await tx.execute(`DELETE FROM call_transcript_lines WHERE tenant_id = :tenantId AND call_session_id = :c`, { c: callId });
      await tx.execute(`DELETE FROM call_alerts WHERE tenant_id = :tenantId AND call_session_id = :c`, { c: callId });
      await tx.execute(`DELETE FROM call_metrics WHERE tenant_id = :tenantId AND call_session_id = :c`, { c: callId });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'transcript.deleted', entityType: 'call_session', entityId: callId }, ctx);
    });
  }

  /**
   * An agent reads their own calls; transcripts:read_all reads every agent's. Every read is audited. A screen that keeps asking while
   * the call goes on (and for the minute after it) is written down once in a while, not at every question.
   */
  readLines(actor: AuthUser, callId: string, ctx: RequestContext): Promise<TranscriptView> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [call] = await tx.query(`SELECT user_id, status = 'answered' AND (ended_at IS NULL OR ended_at > DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 MINUTE)) AS going
           FROM call_sessions WHERE tenant_id = :tenantId AND id = :id`, { id: callId });
      if (!call || (call.user_id !== actor.userId && !actor.permissions.has('transcripts:read_all'))) throw new NotFoundException('Transcript not found');
      const linesOf = (id: string) => tx.query(
        `SELECT speaker, start_ms, end_ms, text FROM call_transcript_lines WHERE tenant_id = :tenantId AND call_session_id = :c AND created_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${KEEP_DAYS} DAY)
          ORDER BY start_ms, speaker, sequence LIMIT ${MAX_LINES_PER_CALL}`, { c: id });
      const own = await linesOf(callId);
      // Both people are your own users: the same call is recorded twice (dialled and received), each device with its own text.
      const [twin] = await tx.query(
        `SELECT y.id FROM call_sessions x JOIN call_sessions y ON y.tenant_id = :tenantId AND ${TWIN_OF}
          WHERE x.tenant_id = :tenantId AND x.id = :id ORDER BY ABS(TIMESTAMPDIFF(MICROSECOND, x.started_at, y.started_at)) LIMIT 1`, { id: callId });
      const rows = combine(own, twin ? await linesOf(twin.id as string) : []);
      if (rows.length && !(Number(call.going) === 1 && await this.readLately(tx, actor, callId))) await this.audit.log(tx, { actorUserId: actor.userId, action: 'transcript.read', entityType: 'call_session', entityId: callId }, ctx);
      const hitsOf = (id: string) => tx.query(
        `SELECT p.phrase, p.category, a.speaker, a.start_ms FROM call_alerts a JOIN alert_phrases p ON p.tenant_id = :tenantId AND p.id = a.phrase_id
          WHERE a.tenant_id = :tenantId AND a.call_session_id = :c ORDER BY a.start_ms LIMIT 200`, { c: id });
      const hits: Row[] = [...await hitsOf(callId)];
      // the other record's "agent" is this record's "customer"; a phrase both devices caught is listed once
      for (const h of twin ? await hitsOf(twin.id as string) : []) {
        const speaker = h.speaker === 'agent' ? 'customer' : 'agent';
        if (!hits.some((x) => x.phrase === h.phrase && x.speaker === speaker)) hits.push({ ...h, speaker });
      }
      return {
        lines: rows.map((r) => ({ speaker: r.speaker as 'agent' | 'customer', startMs: Number(r.start_ms), endMs: Number(r.end_ms), text: r.text as string })),
        measures: rows.length ? measure(spoken(rows)) : null,
        alerts: hits.map((h): PhraseHit => ({ phrase: h.phrase as string, category: h.category as PhraseCategory, speaker: h.speaker as 'agent' | 'customer', startMs: Number(h.start_ms) })).sort((a, b) => a.startMs - b.startMs),
      };
    });
  }

  private async readLately(tx: SqlRunner, actor: AuthUser, callId: string) {
    const rows = await tx.query(`SELECT 1 FROM audit_logs WHERE tenant_id = :tenantId AND entity_type = 'call_session' AND entity_id = :c AND action = 'transcript.read' AND actor_user_id = :me
      AND created_at > DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${LIVE_AUDIT_MINUTES} MINUTE) LIMIT 1`, { c: callId, me: actor.userId });
    return rows.length > 0;
  }

  /** Answered calls that are going on now. Their text is read one call at a time, through readLines. */
  liveCalls(actor: AuthUser): Promise<{ enabled: boolean; calls: LiveCallView[] }> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      if (!(await this.settings(tx)).enabled) return { enabled: false, calls: [] };
      const rows = await tx.query(
        `SELECT c.id, c.direction, c.from_number, c.to_number, c.answered_at, u.display_name, m.agent_talk_ms, m.customer_talk_ms, m.silence_count, m.silence_ms, m.overlap_count, m.overlap_ms
           FROM call_sessions c LEFT JOIN users u ON u.id = c.user_id AND u.tenant_id = :tenantId
           LEFT JOIN call_metrics m ON m.call_session_id = c.id AND m.tenant_id = :tenantId
          WHERE c.tenant_id = :tenantId AND c.status = 'answered' AND c.ended_at IS NULL AND c.answered_at > DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${MAX_CALL_HOURS} HOUR)
          ORDER BY c.answered_at DESC LIMIT 100`);
      const hits = rows.length ? await tx.query(
        `SELECT DISTINCT a.call_session_id, p.phrase, p.category FROM call_alerts a JOIN alert_phrases p ON p.tenant_id = :tenantId AND p.id = a.phrase_id
          WHERE a.tenant_id = :tenantId AND a.created_at > DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${MAX_CALL_HOURS} HOUR)`) : [];
      return {
        enabled: true,
        calls: rows.map((r): LiveCallView => ({
          callId: r.id as string, agentName: (r.display_name as string) ?? null, direction: r.direction === 'inbound' ? 'received' : 'dialled',
          number: ((r.direction === 'inbound' ? r.from_number : r.to_number) as string) ?? null, answeredAt: new Date(r.answered_at as string).toISOString(),
          measures: r.agent_talk_ms === null ? null : measuresOf(r), phrases: hits.filter((h) => h.call_session_id === r.id).map((h) => ({ phrase: h.phrase as string, category: h.category as PhraseCategory })),
        })),
      };
    });
  }

  listPhrases(actor: AuthUser): Promise<AlertPhraseView[]> {
    return this.db.withTenant(actor.tenantId, async (tx) => (await tx.query(`SELECT id, phrase, category, created_at FROM alert_phrases WHERE tenant_id = :tenantId AND status = 'active' ORDER BY phrase`))
      .map((r) => ({ id: r.id as string, phrase: r.phrase as string, category: r.category as PhraseCategory, createdAt: new Date(r.created_at as string).toISOString() })));
  }

  addPhrase(actor: AuthUser, dto: PhraseDto, ctx: RequestContext): Promise<AlertPhraseView> {
    const phrase = dto.phrase.normalize('NFC').trim().replace(/\s+/g, ' ');
    if (phrase.length < 2) throw new ConflictException('Type a word or phrase of at least two characters');
    const category = dto.category ?? 'risk';
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const active = await tx.query(`SELECT phrase FROM alert_phrases WHERE tenant_id = :tenantId AND status = 'active'`);
      if (active.some((r) => String(r.phrase).toLowerCase() === phrase.toLowerCase())) throw new ConflictException('That phrase is already on the list');
      if (active.length >= MAX_PHRASES) throw new ConflictException(`The list can hold ${MAX_PHRASES} phrases. Remove one first.`);
      const id = newId();
      await tx.execute(`INSERT INTO alert_phrases (id, tenant_id, phrase, category, created_by) VALUES (:id, :tenantId, :p, :cat, :u)`, { id, p: phrase, cat: category, u: actor.userId });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'alert_phrase.added', entityType: 'alert_phrase', entityId: id }, ctx);
      return { id, phrase, category, createdAt: new Date().toISOString() };
    });
  }

  removePhrase(actor: AuthUser, id: string, ctx: RequestContext): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const r = await tx.execute(`UPDATE alert_phrases SET status = 'deleted', deleted_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND id = :id AND status = 'active'`, { id });
      if (!r.affectedRows) throw new NotFoundException('Phrase not found');
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'alert_phrase.removed', entityType: 'alert_phrase', entityId: id }, ctx);
    });
  }

  // ---------------------------------------------------------------- platform admin
  getSettings(tenantId: string): Promise<TranscriptionSettingsView> {
    return this.platformDb.withPlatform(async (tx) => {
      await this.tenant(tx, tenantId);
      const [r] = await tx.query(`SELECT enabled, languages FROM transcription_settings WHERE tenant_id = :t`, { t: tenantId });
      return { enabled: !!r?.enabled, languages: languagesOf(r), ready: this.provider !== null };
    });
  }

  setSettings(actor: AuthUser, tenantId: string, dto: SettingsDto, ctx: RequestContext): Promise<TranscriptionSettingsView> {
    return this.platformDb.withPlatform(async (tx) => {
      await this.tenant(tx, tenantId);
      await tx.execute(
        `INSERT INTO transcription_settings (tenant_id, enabled, languages, updated_by) VALUES (:t, :e, :l, :u)
         ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), languages = VALUES(languages), updated_by = VALUES(updated_by)`,
        { t: tenantId, e: dto.enabled ? 1 : 0, l: dto.languages.join(','), u: actor.userId });
      await this.audit.logForTenant(tx, tenantId, { actorUserId: actor.userId, actorTenantId: actor.tenantId, action: 'transcription.settings_changed', entityType: 'tenant', entityId: tenantId, metadata: { enabled: dto.enabled, languages: dto.languages } }, ctx);
      return { enabled: dto.enabled, languages: dto.languages, ready: this.provider !== null };
    });
  }

  private async tenant(tx: SqlRunner, id: string) {
    if (!(await tx.query(`SELECT 1 FROM tenants WHERE id = :t AND deleted_at IS NULL`, { t: id })).length) throw new NotFoundException('Tenant not found');
  }
}

@ApiTags('transcription')
@ApiBearerAuth()
@Controller({ path: 'transcription', version: '1' })
export class TranscriptionController {
  constructor(private readonly svc: TranscriptionService) {}

  @Get('status') @RequirePermissions('calls:make')
  status(@CurrentUser() u: AuthUser) { return this.svc.status(u); }

  @Post('token') @HttpCode(200) @Throttle({ default: { limit: 30, ttl: 60_000 } }) @RequirePermissions('calls:make')
  token(@CurrentUser() u: AuthUser, @Body() dto: TokenDto, @ReqContext() ctx: RequestContext) { return this.svc.token(u, dto, ctx); }

  @Post('calls/:id/lines') @HttpCode(200) @RequirePermissions('calls:make')
  save(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: LinesDto) { return this.svc.saveLines(u, id, dto); }

  @Get('calls/:id/lines') @RequirePermissions('calls:make')
  read(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.readLines(u, id, ctx); }

  @Get('live') @Throttle({ default: { limit: 120, ttl: 60_000 } }) @RequirePermissions('transcripts:read_all')
  live(@CurrentUser() u: AuthUser) { return this.svc.liveCalls(u); }

  /** The same text as above, for a screen that keeps asking while the call goes on. */
  @Get('live/:id') @Throttle({ default: { limit: 120, ttl: 60_000 } }) @RequirePermissions('transcripts:read_all')
  follow(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.readLines(u, id, ctx); }

  @Get('phrases') @RequirePermissions('tenant:manage')
  phrases(@CurrentUser() u: AuthUser) { return this.svc.listPhrases(u); }

  @Post('phrases') @RequirePermissions('tenant:manage')
  addPhrase(@CurrentUser() u: AuthUser, @Body() dto: PhraseDto, @ReqContext() ctx: RequestContext) { return this.svc.addPhrase(u, dto, ctx); }

  @Delete('phrases/:id') @HttpCode(204) @RequirePermissions('tenant:manage')
  removePhrase(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.removePhrase(u, id, ctx); }

  @Delete('calls/:id/lines') @HttpCode(204) @RequirePermissions('calls:make')
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.deleteLines(u, id, ctx); }
}

@ApiTags('platform')
@ApiBearerAuth()
@UseGuards(PlatformAdminGuard)
@Controller({ path: 'platform/tenants', version: '1' })
export class PlatformTranscriptionController {
  constructor(private readonly svc: TranscriptionService) {}

  @Get(':id/transcription')
  get(@Param('id', ParseUUIDPipe) id: string) { return this.svc.getSettings(id); }

  @Put(':id/transcription')
  set(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SettingsDto, @ReqContext() ctx: RequestContext) { return this.svc.setSettings(u, id, dto, ctx); }
}
