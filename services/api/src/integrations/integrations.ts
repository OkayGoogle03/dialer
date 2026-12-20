import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Inject, Injectable, NotFoundException, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { createHmac, randomBytes } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { IsIn, IsObject, IsOptional, IsString, Length } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { SecretsService } from '../common/crypto/secrets.service';
import { APP_CONFIG, AppConfig } from '../config/env';
import { Database, newId, Row } from '../database/database';
import { BlockedTargetError, guardedLookup } from './netguard';

export const INTEGRATION_KINDS = ['webhook', 'sms', 'email', 'crm', 'storage'] as const;
export type IntegrationKind = (typeof INTEGRATION_KINDS)[number];
export const WEBHOOK_EVENTS = ['lead.created', 'lead.outcome', 'callback.created', 'dnc.added', 'call.completed'] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]*[a-z0-9])?$/i;
const DELIVERY_TIMEOUT_MS = 5000;

export class CreateIntegrationDto {
  @ApiProperty({ enum: INTEGRATION_KINDS }) @IsIn([...INTEGRATION_KINDS]) kind: IntegrationKind;
  @ApiProperty() @IsString() @Length(1, 100) name: string;
  @ApiProperty({ description: 'webhook: { url, events[] }. Other kinds: { host, port, tls?, username?, endpoint? }' }) @IsObject() config: Record<string, unknown>;
  @ApiPropertyOptional({ description: 'Password or API key (saved encrypted). For a webhook the signing secret is made for you.' }) @IsOptional() @IsString() @Length(1, 500) secret?: string;
}
export class UpdateIntegrationDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 100) name?: string;
  @ApiPropertyOptional({ enum: ['active', 'disabled'] }) @IsOptional() @IsIn(['active', 'disabled']) status?: 'active' | 'disabled';
  @ApiPropertyOptional() @IsOptional() @IsObject() config?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 500) secret?: string;
}

export interface IntegrationView {
  id: string; kind: IntegrationKind; name: string; status: 'active' | 'disabled'; config: Record<string, unknown>; hasSecret: boolean;
  lastTestAt: string | null; lastTestOk: boolean | null; lastTestMessage: string | null; createdAt: string;
}
export interface IntegrationLogView { id: string; event: string; ok: boolean; statusCode: number | null; durationMs: number | null; message: string | null; createdAt: string }

const toView = (r: Row): IntegrationView => ({
  id: r.id, kind: r.kind, name: r.name, status: r.status, config: typeof r.config === 'string' ? JSON.parse(r.config) : (r.config ?? {}), hasSecret: !!r.secret_enc,
  lastTestAt: r.last_test_at ? r.last_test_at.toISOString() : null, lastTestOk: r.last_test_ok === null ? null : !!r.last_test_ok, lastTestMessage: r.last_test_message, createdAt: r.created_at.toISOString(),
});

/** Checks and cleans the settings of one kind. Only known settings are kept. */
export function cleanConfig(kind: IntegrationKind, raw: Record<string, unknown>, allowHttp: boolean): Record<string, unknown> {
  if (kind === 'webhook') {
    let u: URL;
    try { u = new URL(String(raw.url ?? '')); } catch { throw new BadRequestException('Enter the full web address (URL) to send to'); }
    if (u.protocol !== 'https:' && !(allowHttp && u.protocol === 'http:')) throw new BadRequestException('The web address must start with https://');
    if (u.username || u.password) throw new BadRequestException('Do not put a user name or password in the web address');
    const events = Array.isArray(raw.events) ? [...new Set(raw.events.map(String))] : [];
    if (!events.length) throw new BadRequestException('Choose at least one event to send');
    const bad = events.filter((e) => !(WEBHOOK_EVENTS as readonly string[]).includes(e));
    if (bad.length) throw new BadRequestException(`Unknown event: ${bad.join(', ')}`);
    return { url: u.toString(), events };
  }
  const host = String(raw.host ?? '').trim();
  if (!HOST_RE.test(host)) throw new BadRequestException('Enter the server name or address, without http:// or a path');
  const port = Number(raw.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new BadRequestException('Enter the port number (1 to 65535)');
  const out: Record<string, unknown> = { host, port, tls: raw.tls !== false };
  if (raw.username !== undefined && String(raw.username).trim()) out.username = String(raw.username).trim().slice(0, 200);
  if (raw.endpoint !== undefined && String(raw.endpoint).trim()) {
    let e: URL;
    try { e = new URL(String(raw.endpoint)); } catch { throw new BadRequestException('The endpoint must be a full web address'); }
    if (e.protocol !== 'https:' && !(allowHttp && e.protocol === 'http:')) throw new BadRequestException('The endpoint must start with https://');
    out.endpoint = e.toString();
  }
  return out;
}

export const signBody = (secret: string, timestamp: number, body: string) => createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');

/** One request. Never follows a redirect; the address is checked again at the moment of connecting. Resolves with the status code. */
function postJson(url: URL, headers: Record<string, string>, body: string, allowPrivate: boolean): Promise<number> {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.request(url, { method: 'POST', headers: { ...headers, 'Content-Length': Buffer.byteLength(body) }, timeout: DELIVERY_TIMEOUT_MS, lookup: guardedLookup(allowPrivate) as never }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode ?? 0));
    });
    req.on('timeout', () => req.destroy(new Error('Timed out after 5 seconds')));
    req.on('error', reject);
    req.end(body);
  });
}

function tcpConnect(host: string, port: number, allowPrivate: boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = net.connect({ host, port, timeout: DELIVERY_TIMEOUT_MS, lookup: guardedLookup(allowPrivate) as never });
    s.once('connect', () => { s.destroy(); resolve(); });
    s.once('timeout', () => { s.destroy(); reject(new Error('Timed out after 5 seconds')); });
    s.once('error', reject);
  });
}

const failText = (e: unknown) => (e instanceof BlockedTargetError ? e.message : ((e as { code?: string }).code ? `Could not connect (${(e as { code: string }).code})` : (e as Error).message || 'Failed')).slice(0, 300);

@Injectable()
export class IntegrationsService {
  constructor(private readonly db: Database, private readonly audit: AuditService, private readonly secrets: SecretsService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  list(actor: AuthUser) {
    return this.db.withTenant(actor.tenantId, async (tx) => (await tx.query(`SELECT * FROM integrations WHERE tenant_id = :tenantId AND record_status = 1 ORDER BY kind, name`)).map(toView));
  }

  create(actor: AuthUser, dto: CreateIntegrationDto, ctx: RequestContext) {
    const config = cleanConfig(dto.kind, dto.config, this.config.integrations.allowPrivateTargets);
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const id = newId();
      // a webhook is signed with a secret made here and shown once; the other kinds keep the password or key the person gave
      const secret = dto.kind === 'webhook' ? `whsec_${randomBytes(24).toString('base64url')}` : dto.secret;
      try {
        await tx.execute(`INSERT INTO integrations (id, tenant_id, kind, name, config, secret_enc, created_by) VALUES (:id, :tenantId, :k, :n, :c, :s, :u)`,
          { id, k: dto.kind, n: dto.name.trim(), c: JSON.stringify(config), s: secret ? this.secrets.encrypt(secret) : null, u: actor.userId });
      } catch (e) { throw (e as { code?: string }).code === 'ER_DUP_ENTRY' ? new ConflictException('A connection with this name already exists') : e; }
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'integration.created', entityType: 'integration', entityId: id, metadata: { kind: dto.kind } }, ctx);
      const [row] = await tx.query(`SELECT * FROM integrations WHERE tenant_id = :tenantId AND id = :id`, { id });
      return { ...toView(row), ...(dto.kind === 'webhook' ? { signingSecret: secret } : {}) };
    });
  }

  update(actor: AuthUser, id: string, dto: UpdateIntegrationDto, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const cur = await this.load(tx, id);
      const sets: string[] = [];
      const p: Record<string, unknown> = { id };
      if (dto.name !== undefined) { sets.push('name = :n'); p.n = dto.name.trim(); }
      if (dto.status !== undefined) { sets.push('status = :s'); p.s = dto.status; }
      if (dto.config !== undefined) { sets.push('config = :c'); p.c = JSON.stringify(cleanConfig(cur.kind, dto.config, this.config.integrations.allowPrivateTargets)); sets.push('last_test_ok = NULL, last_test_at = NULL, last_test_message = NULL'); }
      if (dto.secret !== undefined) {
        if (cur.kind === 'webhook') throw new BadRequestException('The signing secret of a webhook cannot be chosen. Delete the webhook and create it again for a new one.');
        sets.push('secret_enc = :e'); p.e = this.secrets.encrypt(dto.secret);
      }
      try { if (sets.length) await tx.execute(`UPDATE integrations SET ${sets.join(', ')} WHERE tenant_id = :tenantId AND id = :id`, p); } catch (e) { throw (e as { code?: string }).code === 'ER_DUP_ENTRY' ? new ConflictException('A connection with this name already exists') : e; }
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'integration.updated', entityType: 'integration', entityId: id, metadata: { fields: Object.keys(dto).filter((k) => k !== 'secret') } }, ctx);
      return toView(await this.load(tx, id));
    });
  }

  remove(actor: AuthUser, id: string, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      await this.load(tx, id);
      await tx.execute(`UPDATE integrations SET deleted_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND id = :id`, { id });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'integration.deleted', entityType: 'integration', entityId: id }, ctx);
    });
  }

  logs(actor: AuthUser, id: string): Promise<IntegrationLogView[]> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      await this.load(tx, id);
      return (await tx.query(`SELECT * FROM integration_logs WHERE tenant_id = :tenantId AND integration_id = :id ORDER BY created_at DESC, id LIMIT 100`, { id }))
        .map((r) => ({ id: r.id, event: r.event, ok: !!r.ok, statusCode: r.status_code, durationMs: r.duration_ms, message: r.message, createdAt: r.created_at.toISOString() }));
    });
  }

  /** A real test: a webhook gets a "ping" event, anything else gets a TCP connection to its host and port. The result is what really happened. */
  async test(actor: AuthUser, id: string, ctx: RequestContext): Promise<{ ok: boolean; message: string }> {
    const row = await this.db.withTenant(actor.tenantId, (tx) => this.load(tx, id));
    const result = row.kind === 'webhook'
      ? await this.deliver(actor.tenantId, row, 'ping', { message: 'Test from Dialer' })
      : await this.connectTest(actor.tenantId, row);
    await this.db.withTenant(actor.tenantId, async (tx) => {
      await tx.execute(`UPDATE integrations SET last_test_at = UTC_TIMESTAMP(3), last_test_ok = :ok, last_test_message = :m WHERE tenant_id = :tenantId AND id = :id`, { id, ok: result.ok ? 1 : 0, m: result.message.slice(0, 300) });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'integration.tested', entityType: 'integration', entityId: id, metadata: { ok: result.ok } }, ctx);
    });
    return result;
  }

  private async connectTest(tenantId: string, row: Row & { config: Record<string, unknown> }): Promise<{ ok: boolean; message: string }> {
    const started = Date.now();
    let result: { ok: boolean; message: string };
    try { await tcpConnect(String(row.config.host), Number(row.config.port), this.config.integrations.allowPrivateTargets); result = { ok: true, message: `Connected to ${row.config.host}:${row.config.port}. Only the connection was tested; no sign-in was tried.` }; } catch (e) { result = { ok: false, message: failText(e) }; }
    await this.log(tenantId, row.id, 'test', result.ok, null, Date.now() - started, result.message);
    return result;
  }

  /** Sends one event to one webhook, signed. Returns what happened and writes it to the log. */
  async deliver(tenantId: string, row: Row & { config: Record<string, unknown> }, event: string, data: Record<string, unknown>): Promise<{ ok: boolean; message: string }> {
    const secret = row.secret_enc ? this.secrets.decrypt(row.secret_enc) : '';
    const deliveryId = newId();
    const body = JSON.stringify({ id: deliveryId, event, createdAt: new Date().toISOString(), data });
    const ts = Math.floor(Date.now() / 1000);
    const started = Date.now();
    let status: number | null = null;
    let message = 'Failed';
    let ok = false;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        status = await postJson(new URL(String(row.config.url)), {
          'Content-Type': 'application/json', 'User-Agent': 'Dialer-Webhook/1', 'X-Dialer-Event': event, 'X-Dialer-Delivery': deliveryId, 'X-Dialer-Signature': `t=${ts},v1=${signBody(secret, ts, body)}`,
        }, body, this.config.integrations.allowPrivateTargets);
        ok = status >= 200 && status < 300;
        message = ok ? `Delivered (HTTP ${status})` : `The receiver answered HTTP ${status}`;
        if (ok || status < 500) break; // a 5xx is tried once more
      } catch (e) {
        status = null; message = failText(e);
        if (e instanceof BlockedTargetError) break;
      }
      if (attempt === 1) await new Promise((r) => setTimeout(r, this.config.integrations.retryDelayMs));
    }
    await this.log(tenantId, row.id, event, ok, status, Date.now() - started, message);
    return { ok, message };
  }

  /**
   * One text message through the company's SMS connection: a signed-in HTTPS request with {to, message, sender}.
   * Returns what happened in words that fit after "SMS " on a lead's history.
   */
  async sendSms(tenantId: string, to: string, message: string): Promise<string> {
    const [row] = await this.db.withTenant(tenantId, (tx) => tx.query(`SELECT * FROM integrations WHERE tenant_id = :tenantId AND record_status = 1 AND kind = 'sms' AND status = 'active' ORDER BY name LIMIT 1`));
    const cfg = row ? (typeof row.config === 'string' ? JSON.parse(row.config) : row.config) : null;
    if (!cfg?.endpoint) return 'not sent, no SMS connection with a sending address is switched on';
    const started = Date.now();
    let status: number | null = null;
    let fail = '';
    try {
      status = await postJson(new URL(String(cfg.endpoint)), {
        'Content-Type': 'application/json', 'User-Agent': 'Dialer-Sms/1', ...(row.secret_enc ? { Authorization: `Bearer ${this.secrets.decrypt(row.secret_enc)}` } : {}),
      }, JSON.stringify({ to, message, sender: cfg.username ?? null }), this.config.integrations.allowPrivateTargets);
    } catch (e) { fail = failText(e); }
    const ok = status !== null && status >= 200 && status < 300;
    await this.log(tenantId, row.id as string, 'sms', ok, status, Date.now() - started, ok ? 'Sent' : fail || `The provider answered HTTP ${status}`);
    return ok ? 'sent' : `not sent (${fail || `HTTP ${status}`})`;
  }

  /** Sends an event to every active webhook that asked for it. Never throws and never makes the caller wait: a slow receiver must not slow a call down. */
  emit(tenantId: string, event: WebhookEvent, data: Record<string, unknown>): void {
    void (async () => {
      const hooks = await this.db.withTenant(tenantId, (tx) => tx.query(`SELECT * FROM integrations WHERE tenant_id = :tenantId AND record_status = 1 AND kind = 'webhook' AND status = 'active'`));
      await Promise.all(hooks.map((h) => {
        const cfg = typeof h.config === 'string' ? JSON.parse(h.config) : h.config;
        return Array.isArray(cfg?.events) && cfg.events.includes(event) ? this.deliver(tenantId, { ...h, config: cfg }, event, data) : null;
      }));
    })().catch(() => undefined);
  }

  private log(tenantId: string, integrationId: string, event: string, ok: boolean, status: number | null, ms: number, message: string) {
    return this.db.withTenant(tenantId, (tx) => tx.execute(
      `INSERT INTO integration_logs (id, tenant_id, integration_id, event, ok, status_code, duration_ms, message) VALUES (:id, :tenantId, :i, :e, :ok, :s, :ms, :m)`,
      { id: newId(), i: integrationId, e: event.slice(0, 40), ok: ok ? 1 : 0, s: status, ms, m: message.slice(0, 300) })).catch(() => undefined);
  }

  private async load(tx: { query: (sql: string, p?: Record<string, unknown>) => Promise<Row[]> }, id: string) {
    const [row] = await tx.query(`SELECT * FROM integrations WHERE tenant_id = :tenantId AND record_status = 1 AND id = :id`, { id });
    if (!row) throw new NotFoundException('Connection not found');
    return { ...row, config: typeof row.config === 'string' ? JSON.parse(row.config) : (row.config ?? {}) } as Row & { kind: IntegrationKind; config: Record<string, unknown> };
  }
}

@ApiTags('integrations')
@ApiBearerAuth()
@Controller({ path: 'integrations', version: '1' })
export class IntegrationsController {
  constructor(private readonly svc: IntegrationsService) {}

  @Get() @RequirePermissions('tenant:manage')
  list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }

  @Post() @RequirePermissions('tenant:manage')
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateIntegrationDto, @ReqContext() ctx: RequestContext) { return this.svc.create(u, dto, ctx); }

  @Patch(':id') @RequirePermissions('tenant:manage')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateIntegrationDto, @ReqContext() ctx: RequestContext) { return this.svc.update(u, id, dto, ctx); }

  @Delete(':id') @HttpCode(204) @RequirePermissions('tenant:manage')
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.remove(u, id, ctx); }

  @Post(':id/test') @HttpCode(200) @RequirePermissions('tenant:manage')
  test(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.test(u, id, ctx); }

  @Get(':id/logs') @RequirePermissions('tenant:manage')
  logs(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.logs(u, id); }
}
