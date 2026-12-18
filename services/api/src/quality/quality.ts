import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { QA_KINDS, QA_PLACES, type QaCriterion, type QaEvaluation, type QaOverview, type QaResult, type Sentiment } from '@dialer/shared-types';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, Length, Max, Min, ValidateNested } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { Database, Row, SqlRunner } from '../database/database';
import { measure } from '../transcription/analysis';
import { customerMood, scoreCall, STARTER_CRITERIA } from './scoring';

const MAX_CRITERIA = 30;
const BATCH = 50;
const KEEP_DAYS = 90; // the saved text is removed after this, so older calls can no longer be scored

export class CriterionDto implements QaCriterion {
  @ApiProperty() @IsString() @Length(2, 100) name: string;
  @ApiProperty({ enum: QA_KINDS }) @IsIn([...QA_KINDS]) kind: QaCriterion['kind'];
  @ApiProperty({ type: [String] }) @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) @Length(1, 100, { each: true }) phrases: string[];
  @ApiProperty({ enum: QA_PLACES }) @IsIn([...QA_PLACES]) place: QaCriterion['place'];
  @ApiProperty({ nullable: true }) @IsOptional() @IsInt() @Min(5) @Max(600) seconds: number | null;
  @ApiProperty({ nullable: true }) @IsOptional() @IsInt() @Min(0) @Max(100) min: number | null;
  @ApiProperty({ nullable: true }) @IsOptional() @IsInt() @Min(0) @Max(100) max: number | null;
  @ApiProperty() @IsInt() @Min(1) @Max(100) weight: number;
}
export class ScorecardDto {
  @ApiProperty({ type: [CriterionDto] }) @IsArray() @ArrayMaxSize(MAX_CRITERIA) @ValidateNested({ each: true }) @Type(() => CriterionDto) criteria: CriterionDto[];
}

const num = (v: unknown) => Number(v ?? 0);
const orNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const json = <T>(v: unknown): T => (typeof v === 'string' ? JSON.parse(v) : v) as T;

const toCriterion = (r: Row): QaCriterion => ({
  name: r.name as string, kind: r.kind, phrases: String(r.phrases ?? '').split('\n').filter(Boolean), place: r.place, seconds: orNull(r.seconds), min: orNull(r.min_value), max: orNull(r.max_value), weight: num(r.weight),
});

/** What is wrong with a criterion, or null. */
export function problemWith(c: QaCriterion): string | null {
  const tidy = c.phrases.map((p) => p.trim()).filter(Boolean);
  if ((c.kind === 'says' || c.kind === 'avoids') && !tidy.length) return `"${c.name}" needs at least one phrase`;
  if (c.kind === 'talk_share' && c.min === null && c.max === null) return `"${c.name}" needs a lowest or a highest share`;
  if (c.kind === 'talk_share' && c.min !== null && c.max !== null && c.min > c.max) return `"${c.name}": the lowest share is above the highest`;
  if ((c.kind === 'silences' || c.kind === 'overlaps') && (c.max === null || c.max > 50)) return `"${c.name}" needs the most allowed, up to 50`;
  if (c.place !== 'any' && c.kind === 'says' && c.seconds === null) return null; // a default length is used
  return null;
}

/** Scores what a company's agents say on calls, against a scorecard the company writes, and keeps every result. */
@Injectable()
export class QualityService {
  constructor(private readonly db: Database, private readonly audit: AuditService) {}

  criteria(actor: AuthUser): Promise<QaCriterion[]> {
    return this.db.withTenant(actor.tenantId, (tx) => this.load(tx));
  }

  private async load(tx: SqlRunner): Promise<QaCriterion[]> {
    return (await tx.query(`SELECT name, kind, phrases, place, seconds, min_value, max_value, weight FROM qa_criteria WHERE tenant_id = :tenantId ORDER BY sort_order, created_at, id`)).map(toCriterion);
  }

  save(actor: AuthUser, dto: ScorecardDto, ctx: RequestContext): Promise<QaCriterion[]> {
    const list = dto.criteria.map((c): QaCriterion => ({
      name: c.name.normalize('NFC').trim().replace(/\s+/g, ' '), kind: c.kind, phrases: [...new Set(c.phrases.map((p) => p.normalize('NFC').trim()).filter(Boolean))],
      place: c.kind === 'says' ? c.place : 'any', seconds: c.kind === 'says' && c.place !== 'any' ? c.seconds : null,
      min: c.kind === 'talk_share' ? c.min : null, max: c.kind === 'talk_share' || c.kind === 'silences' || c.kind === 'overlaps' ? c.max : null, weight: c.weight,
    }));
    for (const c of list) { const p = problemWith(c); if (p) throw new BadRequestException(p); }
    if (new Set(list.map((c) => c.name.toLowerCase())).size !== list.length) throw new BadRequestException('Two criteria have the same name');
    return this.db.withTenant(actor.tenantId, async (tx) => {
      await tx.execute(`DELETE FROM qa_criteria WHERE tenant_id = :tenantId`);
      let order = 0;
      for (const c of list) {
        await tx.execute(
          `INSERT INTO qa_criteria (id, tenant_id, name, kind, phrases, place, seconds, min_value, max_value, weight, sort_order) VALUES (UUID(), :tenantId, :n, :k, :p, :pl, :s, :mi, :ma, :w, :o)`,
          { n: c.name, k: c.kind, p: c.phrases.join('\n') || null, pl: c.place, s: c.seconds, mi: c.min, ma: c.max, w: c.weight, o: order += 10 });
      }
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'quality.scorecard_saved', entityType: 'scorecard', entityId: actor.tenantId, metadata: { criteria: list.length } }, ctx);
      return list;
    });
  }

  async starter(actor: AuthUser, ctx: RequestContext): Promise<QaCriterion[]> {
    if ((await this.criteria(actor)).length) throw new ConflictException('There is already a scorecard');
    return this.save(actor, { criteria: STARTER_CRITERIA as CriterionDto[] }, ctx);
  }

  /** The stored score of a call, or null when it was not scored yet. An agent sees only their own calls. */
  get(actor: AuthUser, callId: string): Promise<QaEvaluation | null> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [call] = await tx.query(`SELECT user_id FROM call_sessions WHERE tenant_id = :tenantId AND id = :c`, { c: callId });
      if (!call || (call.user_id !== actor.userId && !actor.permissions.has('transcripts:read_all'))) throw new NotFoundException('Call not found');
      return this.stored(tx, callId);
    });
  }

  private async stored(tx: SqlRunner, callId: string): Promise<QaEvaluation | null> {
    const [r] = await tx.query(
      `SELECT e.*, u.display_name FROM qa_evaluations e LEFT JOIN users u ON u.tenant_id = :tenantId AND u.id = e.user_id WHERE e.tenant_id = :tenantId AND e.call_session_id = :c`, { c: callId });
    return r ? this.view(r) : null;
  }

  private view(r: Row): QaEvaluation {
    return { callId: r.call_session_id, userId: r.user_id ?? null, agentName: r.display_name ?? null, score: num(r.score), sentiment: r.sentiment as Sentiment, positiveWords: num(r.positive_words), negativeWords: num(r.negative_words),
      results: json<QaResult[]>(r.results), evaluatedAt: r.evaluated_at.toISOString() };
  }

  evaluate(actor: AuthUser, callId: string, ctx: RequestContext): Promise<QaEvaluation> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const done = await this.score(tx, actor.userId, callId);
      if (done === 'no_scorecard') throw new BadRequestException('Write a scorecard first');
      if (done === 'no_call') throw new NotFoundException('Call not found');
      if (done === 'no_text') throw new BadRequestException('No transcript was saved for this call, so there is nothing to score');
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'quality.evaluated', entityType: 'call', entityId: callId, metadata: { score: done.score } }, ctx);
      return done;
    });
  }

  /** Scores one call with the scorecard as it is now, replacing an earlier score. */
  private async score(tx: SqlRunner, by: string | null, callId: string): Promise<QaEvaluation | 'no_scorecard' | 'no_call' | 'no_text'> {
    const criteria = await this.load(tx);
    if (!criteria.length) return 'no_scorecard';
    const [call] = await tx.query(`SELECT user_id FROM call_sessions WHERE tenant_id = :tenantId AND id = :c`, { c: callId });
    if (!call) return 'no_call';
    const rows = await tx.query(`SELECT speaker, start_ms, end_ms, text FROM call_transcript_lines WHERE tenant_id = :tenantId AND call_session_id = :c ORDER BY start_ms, sequence`, { c: callId });
    if (!rows.length) return 'no_text';
    const lines = rows.map((l) => ({ speaker: l.speaker as string, startMs: num(l.start_ms), endMs: num(l.end_ms), text: l.text as string }));
    const { score, results } = scoreCall(criteria, lines, measure(lines));
    const mood = customerMood(lines);
    await tx.execute(
      `INSERT INTO qa_evaluations (tenant_id, call_session_id, user_id, score, sentiment, positive_words, negative_words, results, evaluated_by, evaluated_at)
       VALUES (:tenantId, :c, :u, :s, :m, :p, :n, :r, :by, UTC_TIMESTAMP(3))
       ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), score = VALUES(score), sentiment = VALUES(sentiment), positive_words = VALUES(positive_words), negative_words = VALUES(negative_words),
         results = VALUES(results), evaluated_by = VALUES(evaluated_by), evaluated_at = VALUES(evaluated_at)`,
      { c: callId, u: call.user_id ?? null, s: score, m: mood.sentiment, p: mood.positive, n: mood.negative, r: JSON.stringify(results), by });
    return (await this.stored(tx, callId))!;
  }

  /** Scores recent calls that have a transcript and no score yet, a batch at a time. */
  async scorePending(actor: AuthUser, ctx: RequestContext): Promise<{ scored: number; remaining: number }> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      if (!(await this.load(tx)).length) throw new BadRequestException('Write a scorecard first: Quality, Scorecard, Add a starter scorecard');
      const ids = await this.unscored(tx, BATCH);
      let scored = 0;
      for (const id of ids) if (typeof (await this.score(tx, actor.userId, id)) === 'object') scored++;
      if (scored) await this.audit.log(tx, { actorUserId: actor.userId, action: 'quality.batch_scored', entityType: 'scorecard', entityId: actor.tenantId, metadata: { scored } }, ctx);
      const [{ n }] = await tx.query(`SELECT COUNT(*) AS n FROM (${this.UNSCORED} LIMIT 1000) x`);
      return { scored, remaining: Number(n) };
    });
  }

  private readonly UNSCORED = `SELECT s.id FROM call_sessions s WHERE s.tenant_id = :tenantId AND s.started_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${KEEP_DAYS} DAY) AND s.ended_at IS NOT NULL
      AND EXISTS (SELECT 1 FROM call_transcript_lines l WHERE l.tenant_id = :tenantId AND l.call_session_id = s.id)
      AND NOT EXISTS (SELECT 1 FROM qa_evaluations e WHERE e.tenant_id = :tenantId AND e.call_session_id = s.id) ORDER BY s.started_at DESC`;
  private async unscored(tx: SqlRunner, limit: number) { return (await tx.query(`${this.UNSCORED} LIMIT ${limit}`)).map((r) => r.id as string); }

  overview(actor: AuthUser, days: number): Promise<QaOverview> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const rows = await tx.query(
        `SELECT e.call_session_id, e.user_id, e.score, e.sentiment, e.results, e.evaluated_at, s.started_at, u.display_name
           FROM qa_evaluations e JOIN call_sessions s ON s.tenant_id = :tenantId AND s.id = e.call_session_id LEFT JOIN users u ON u.tenant_id = :tenantId AND u.id = e.user_id
          WHERE e.tenant_id = :tenantId AND s.started_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL :d DAY) ORDER BY s.started_at DESC LIMIT 1000`, { d: days });
      const agents = new Map<string, { name: string; n: number; sum: number }>();
      const criteria = new Map<string, { n: number; passed: number }>();
      const sentiment: Record<Sentiment, number> = { positive: 0, neutral: 0, negative: 0 };
      for (const r of rows) {
        const key = (r.user_id as string) ?? '';
        const a = agents.get(key) ?? { name: (r.display_name as string) ?? 'Unknown', n: 0, sum: 0 };
        a.n++; a.sum += num(r.score); agents.set(key, a);
        sentiment[r.sentiment as Sentiment]++;
        for (const x of json<QaResult[]>(r.results)) { const c = criteria.get(x.name) ?? { n: 0, passed: 0 }; c.n++; if (x.passed) c.passed++; criteria.set(x.name, c); }
      }
      const [{ n: pending }] = await tx.query(`SELECT COUNT(*) AS n FROM (${this.UNSCORED} LIMIT 1000) x`);
      return {
        days, count: rows.length, averageScore: rows.length ? Math.round(rows.reduce((n, r) => n + num(r.score), 0) / rows.length) : null, sentiment, pending: Number(pending),
        agents: [...agents].map(([userId, a]) => ({ userId: userId || null, name: a.name, count: a.n, averageScore: Math.round(a.sum / a.n) })).sort((x, y) => y.averageScore - x.averageScore),
        criteria: [...criteria].map(([name, c]) => ({ name, count: c.n, passRate: Math.round((c.passed / c.n) * 100) })).sort((x, y) => x.passRate - y.passRate),
        calls: rows.slice(0, 200).map((r) => ({ callId: r.call_session_id as string, agentName: (r.display_name as string) ?? null, startedAt: r.started_at.toISOString(), score: num(r.score), sentiment: r.sentiment as Sentiment })),
      };
    });
  }
}

@ApiTags('quality')
@ApiBearerAuth()
@Controller({ path: 'quality', version: '1' })
export class QualityController {
  constructor(private readonly svc: QualityService) {}

  @Get('criteria') @RequirePermissions('transcripts:read_all')
  criteria(@CurrentUser() u: AuthUser) { return this.svc.criteria(u); }

  @Put('criteria') @RequirePermissions('tenant:manage')
  save(@CurrentUser() u: AuthUser, @Body() dto: ScorecardDto, @ReqContext() ctx: RequestContext) { return this.svc.save(u, dto, ctx); }

  @Post('criteria/starter') @HttpCode(200) @RequirePermissions('tenant:manage')
  starter(@CurrentUser() u: AuthUser, @ReqContext() ctx: RequestContext) { return this.svc.starter(u, ctx); }

  @Get('overview') @RequirePermissions('transcripts:read_all')
  overview(@CurrentUser() u: AuthUser, @Query('days') days?: string) {
    const d = Number(days ?? 7);
    if (!Number.isInteger(d) || d < 1 || d > KEEP_DAYS) throw new BadRequestException(`days must be 1 to ${KEEP_DAYS}`);
    return this.svc.overview(u, d);
  }

  @Post('score-pending') @HttpCode(200) @RequirePermissions('transcripts:read_all')
  pending(@CurrentUser() u: AuthUser, @ReqContext() ctx: RequestContext) { return this.svc.scorePending(u, ctx); }

  @Get('calls/:id') @RequirePermissions('calls:make')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u, id).then((e) => e ?? { callId: id, score: null }); }

  @Post('calls/:id/evaluate') @HttpCode(200) @RequirePermissions('transcripts:read_all')
  evaluate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.evaluate(u, id, ctx); }
}
