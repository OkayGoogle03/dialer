import { Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, HttpException, Inject, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Put, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { TRANSCRIPTION_LANGUAGES, type TranscriptionGrant, type TranscriptionSettingsView, type TranscriptionStatus } from '@dialer/shared-types';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsString, IsUUID, Length, Max, Min, ValidateNested } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { APP_CONFIG, AppConfig } from '../config/env';
import { Database, newId, PlatformDatabase, Row, SqlRunner } from '../database/database';
import { dncKey } from '../leads/eligibility';
import { PlatformAdminGuard } from '../platform/platform.guard';
import { maskSensitive } from './mask';
import { DeepgramProvider, SpeechToTextError, SpeechToTextProvider } from './provider';

/** How long a token may be used to OPEN a stream. A stream that is open stays open after it; a reconnect asks for a new one. */
const TOKEN_TTL_SECONDS = 60;
/** A call reported as answered longer ago than this is treated as stale: its end was probably never reported. */
const MAX_CALL_HOURS = 4;
/** Reconnects are normal, endless token requests for one call are not. */
export const MAX_TOKENS_PER_CALL = 40;
export const KEEP_DAYS = 90;
const MAX_LINES_PER_CALL = 3000;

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
 * their own microphone, which is clearer than what the other side heard over the call; what was heard fills in when that is missing.
 * The other record's "agent" is this record's "customer".
 */
export function combine(own: Row[], other: Row[]): Row[] {
  const of = (list: Row[], speaker: string, as: string) => list.filter((r) => r.speaker === speaker).map((r): Row => ({ ...r, speaker: as }));
  const mine = of(own, 'agent', 'agent');
  const theirs = of(other, 'agent', 'customer');
  return [...(mine.length ? mine : of(other, 'customer', 'agent')), ...(theirs.length ? theirs : of(own, 'customer', 'customer'))]
    .sort((x, y) => Number(x.start_ms) - Number(y.start_ms));
}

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
  saveLines(actor: AuthUser, callId: string, dto: LinesDto): Promise<{ saved: number }> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      if (!(await this.settings(tx)).enabled) throw new ForbiddenException('Live transcription is not switched on for your company');
      const call = await this.ownCall(tx, actor, callId);
      if (!call.answered_at || Number(call.long_over) === 1) throw new ConflictException('Lines can only be added to a call that was answered and has not been over for long');
      if (await this.refused(tx, call)) throw new ForbiddenException('This customer has refused transcription');
      const [{ n }] = await tx.query(`SELECT COUNT(*) AS n FROM call_transcript_lines WHERE tenant_id = :tenantId AND call_session_id = :c`, { c: callId });
      if (Number(n) + dto.lines.length > MAX_LINES_PER_CALL) throw new HttpException('This call has too many transcript lines', 429);
      await tx.execute(`DELETE FROM call_transcript_lines WHERE tenant_id = :tenantId AND created_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${KEEP_DAYS} DAY) LIMIT 500`);
      let saved = 0;
      for (const l of dto.lines) {
        const r = await tx.execute(
          `INSERT IGNORE INTO call_transcript_lines (id, tenant_id, call_session_id, speaker, sequence, start_ms, end_ms, text) VALUES (:id, :tenantId, :c, :sp, :sq, :s, :e, :t)`,
          { id: newId(), c: callId, sp: l.speaker, sq: l.sequence, s: l.startMs, e: Math.max(l.startMs, l.endMs), t: maskSensitive(l.text).slice(0, 2000) });
        saved += r.affectedRows;
      }
      return { saved };
    });
  }

  /** The customer said no during the call: what was already saved of it is removed. */
  deleteLines(actor: AuthUser, callId: string, ctx: RequestContext): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      await this.ownCall(tx, actor, callId);
      await tx.execute(`DELETE FROM call_transcript_lines WHERE tenant_id = :tenantId AND call_session_id = :c`, { c: callId });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'transcript.deleted', entityType: 'call_session', entityId: callId }, ctx);
    });
  }

  /** An agent reads their own calls; transcripts:read_all reads every agent's. Every read is audited. */
  readLines(actor: AuthUser, callId: string, ctx: RequestContext): Promise<{ lines: { speaker: string; startMs: number; text: string }[] }> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [call] = await tx.query(`SELECT user_id FROM call_sessions WHERE tenant_id = :tenantId AND id = :id`, { id: callId });
      if (!call || (call.user_id !== actor.userId && !actor.permissions.has('transcripts:read_all'))) throw new NotFoundException('Transcript not found');
      const linesOf = (id: string) => tx.query(
        `SELECT speaker, start_ms, text FROM call_transcript_lines WHERE tenant_id = :tenantId AND call_session_id = :c AND created_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${KEEP_DAYS} DAY)
          ORDER BY start_ms, speaker, sequence LIMIT ${MAX_LINES_PER_CALL}`, { c: id });
      const own = await linesOf(callId);
      // Both people are your own users: the same call is recorded twice (dialled and received), each device with its own text.
      const [twin] = await tx.query(
        `SELECT y.id FROM call_sessions x JOIN call_sessions y ON y.tenant_id = :tenantId AND y.id <> x.id AND y.direction <> x.direction AND y.from_number = x.from_number AND y.to_number = x.to_number
            AND ABS(TIMESTAMPDIFF(SECOND, x.started_at, y.started_at)) <= 15 AND JSON_UNQUOTE(JSON_EXTRACT(y.metadata, '$.callServerId')) = JSON_UNQUOTE(JSON_EXTRACT(x.metadata, '$.callServerId'))
          WHERE x.tenant_id = :tenantId AND x.id = :id LIMIT 1`, { id: callId });
      const rows = combine(own, twin ? await linesOf(twin.id as string) : []);
      if (rows.length) await this.audit.log(tx, { actorUserId: actor.userId, action: 'transcript.read', entityType: 'call_session', entityId: callId }, ctx);
      return { lines: rows.map((r) => ({ speaker: r.speaker as string, startMs: Number(r.start_ms), text: r.text as string })) };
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
