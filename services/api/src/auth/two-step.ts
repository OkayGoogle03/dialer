import { createHash } from 'node:crypto';
import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Put, UnauthorizedException } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';
import { AuditService, normaliseIp } from '../audit/audit.service';
import { IDLE_CHOICES, ipAllowed, MAX_AGE_CHOICES, MAX_ALLOWLIST, parseAllowlist, readPolicy } from './policy';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { AllowBeforeTwoStep, CurrentUser, ReqContext, RequirePermissions } from '../common/auth/decorators';
import { SecretsService } from '../common/crypto/secrets.service';
import { verifyPassword } from '../common/crypto/password';
import { Database, SqlRunner } from '../database/database';
import { newRecoveryCode, newSecret, normaliseRecovery, otpauthUri, verifyTotp } from './totp';

export class CodeDto { @ApiProperty() @IsString() @Length(6, 12) code: string }
export class DisableDto {
  @ApiProperty() @IsString() @Length(1, 200) password: string;
  @ApiProperty() @IsString() @Length(6, 12) code: string;
}
export class SecuritySettingsDto {
  @ApiProperty() @IsBoolean() requireTwoStep: boolean;
  @ApiProperty() @IsBoolean() maskNumbers: boolean;
  @ApiProperty() @IsBoolean() autoScoreCalls: boolean;
  @ApiPropertyOptional({ enum: IDLE_CHOICES }) @IsOptional() @IsIn(IDLE_CHOICES) idleMinutes?: number;
  @ApiPropertyOptional({ description: 'Addresses or ranges, one per line; empty = anywhere' }) @IsOptional() @IsString() @MaxLength(4000) ipAllowlist?: string;
  @ApiPropertyOptional({ minimum: 12, maximum: 64 }) @IsOptional() @IsInt() @Min(12) @Max(64) passwordMinLength?: number;
  @ApiPropertyOptional({ enum: MAX_AGE_CHOICES }) @IsOptional() @IsIn(MAX_AGE_CHOICES) passwordMaxAgeDays?: number;
}

const RECOVERY_CODES = 8;
const sha = (v: string) => createHash('sha256').update(v).digest('hex');
const hashes = (raw: unknown): string[] => { try { const v = JSON.parse(String(raw ?? '[]')); return Array.isArray(v) ? v.map(String) : []; } catch { return []; } };

/**
 * Checks a code a person types for two-step login: from the app, or one of their recovery codes (each works once). Returns what to
 * write back when it is right, or null.
 */
export function checkCode(secretBase32: string, lastStep: number, recoveryJson: unknown, code: string, nowMs = Date.now()): { lastStep: number; recovery: string[] } | null {
  const step = verifyTotp(secretBase32, code.trim(), nowMs, lastStep);
  const left = hashes(recoveryJson);
  if (step !== null) return { lastStep: step, recovery: left };
  const h = sha(normaliseRecovery(code));
  return left.includes(h) ? { lastStep, recovery: left.filter((x) => x !== h) } : null;
}

/** A person's own two-step login: switching it on, checking it, switching it off. */
@Injectable()
export class TwoStepService {
  constructor(private readonly db: Database, private readonly audit: AuditService, private readonly secrets: SecretsService) {}

  status(actor: AuthUser) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [r] = await tx.query(`SELECT confirmed_at, recovery_hashes FROM user_two_step WHERE tenant_id = :tenantId AND user_id = :u`, { u: actor.userId });
      return { enabled: !!r?.confirmed_at, recoveryCodesLeft: r?.confirmed_at ? hashes(r.recovery_hashes).length : 0, required: await this.required(tx) };
    });
  }

  private async required(tx: SqlRunner) {
    const [p] = await tx.query(`SELECT require_two_step FROM security_settings WHERE tenant_id = :tenantId`);
    return !!p?.require_two_step;
  }

  /** A new secret for the authenticator app. It does nothing until the first code from the app has been typed in. */
  setup(actor: AuthUser, ctx: RequestContext) {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [u] = await tx.query(`SELECT email FROM users WHERE tenant_id = :tenantId AND id = :u AND deleted_at IS NULL`, { u: actor.userId });
      const [t] = await tx.query(`SELECT name FROM tenants WHERE id = :tenantId`);
      const [have] = await tx.query(`SELECT confirmed_at FROM user_two_step WHERE tenant_id = :tenantId AND user_id = :u FOR UPDATE`, { u: actor.userId });
      if (have?.confirmed_at) throw new ConflictException('Two-step login is already on. Turn it off first to set it up again.');
      const secret = newSecret();
      await tx.execute(
        `INSERT INTO user_two_step (tenant_id, user_id, secret_enc) VALUES (:tenantId, :u, :s)
         ON DUPLICATE KEY UPDATE secret_enc = VALUES(secret_enc), confirmed_at = NULL, last_step = 0, recovery_hashes = NULL`, { u: actor.userId, s: this.secrets.encrypt(secret) });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'auth.two_step_setup_started', entityType: 'user', entityId: actor.userId }, ctx);
      return { secret, uri: otpauthUri(secret, u.email as string, (t?.name as string) || 'Dialer') };
    });
  }

  /** The first code from the app switches it on, and gives the recovery codes, which are shown only now. */
  confirm(actor: AuthUser, code: string, ctx: RequestContext): Promise<{ recoveryCodes: string[] }> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [r] = await tx.query(`SELECT secret_enc, confirmed_at FROM user_two_step WHERE tenant_id = :tenantId AND user_id = :u FOR UPDATE`, { u: actor.userId });
      if (!r) throw new BadRequestException('Start the setup first');
      if (r.confirmed_at) throw new ConflictException('Two-step login is already on');
      const step = verifyTotp(this.secrets.decrypt(r.secret_enc as string), code.trim());
      if (step === null) throw new BadRequestException('That code is not right. Check the code in your app and try again.');
      const codes = Array.from({ length: RECOVERY_CODES }, newRecoveryCode);
      await tx.execute(`UPDATE user_two_step SET confirmed_at = UTC_TIMESTAMP(3), last_step = :s, recovery_hashes = :h WHERE tenant_id = :tenantId AND user_id = :u`,
        { u: actor.userId, s: step, h: JSON.stringify(codes.map((c) => sha(normaliseRecovery(c)))) });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'auth.two_step_enabled', entityType: 'user', entityId: actor.userId }, ctx);
      return { recoveryCodes: codes };
    });
  }

  /** Switching it off needs the password and a code, so someone at a left-open screen cannot do it. */
  async disable(actor: AuthUser, dto: DisableDto, ctx: RequestContext): Promise<void> {
    const refused = await this.db.withTenant(actor.tenantId, async (tx) => {
      const [u] = await tx.query(`SELECT password_hash FROM users WHERE tenant_id = :tenantId AND id = :u AND deleted_at IS NULL`, { u: actor.userId });
      const [r] = await tx.query(`SELECT secret_enc, confirmed_at, last_step, recovery_hashes FROM user_two_step WHERE tenant_id = :tenantId AND user_id = :u FOR UPDATE`, { u: actor.userId });
      if (!r?.confirmed_at) throw new BadRequestException('Two-step login is not on');
      const passwordOk = await verifyPassword(dto.password, u.password_hash as string);
      const codeOk = checkCode(this.secrets.decrypt(r.secret_enc as string), Number(r.last_step), r.recovery_hashes, dto.code);
      if (!passwordOk || !codeOk) {
        // written, and kept: the refusal is returned after this transaction ends, not thrown inside it
        await this.audit.log(tx, { actorUserId: actor.userId, action: 'auth.two_step_disable_refused', entityType: 'user', entityId: actor.userId }, ctx);
        return true;
      }
      await tx.execute(`DELETE FROM user_two_step WHERE tenant_id = :tenantId AND user_id = :u`, { u: actor.userId });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'auth.two_step_disabled', entityType: 'user', entityId: actor.userId }, ctx);
      return false;
    });
    if (refused) throw new UnauthorizedException('The password or the code is not right');
  }

  /** A fresh set of recovery codes; the old ones stop working. Needs a code from the app. */
  newRecoveryCodes(actor: AuthUser, code: string, ctx: RequestContext): Promise<{ recoveryCodes: string[] }> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [r] = await tx.query(`SELECT secret_enc, confirmed_at, last_step, recovery_hashes FROM user_two_step WHERE tenant_id = :tenantId AND user_id = :u FOR UPDATE`, { u: actor.userId });
      if (!r?.confirmed_at) throw new BadRequestException('Two-step login is not on');
      const step = verifyTotp(this.secrets.decrypt(r.secret_enc as string), code.trim(), Date.now(), Number(r.last_step));
      if (step === null) throw new BadRequestException('That code is not right. Use the code from your app.');
      const codes = Array.from({ length: RECOVERY_CODES }, newRecoveryCode);
      await tx.execute(`UPDATE user_two_step SET last_step = :s, recovery_hashes = :h WHERE tenant_id = :tenantId AND user_id = :u`, { u: actor.userId, s: step, h: JSON.stringify(codes.map((c) => sha(normaliseRecovery(c)))) });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'auth.recovery_codes_renewed', entityType: 'user', entityId: actor.userId }, ctx);
      return { recoveryCodes: codes };
    });
  }

  /** An administrator removes someone's two-step login (a lost phone). They sign in with the password and set it up again. */
  reset(actor: AuthUser, userId: string, ctx: RequestContext): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [u] = await tx.query(`SELECT id FROM users WHERE tenant_id = :tenantId AND id = :u AND deleted_at IS NULL`, { u: userId });
      if (!u) throw new NotFoundException('User not found');
      const r = await tx.execute(`DELETE FROM user_two_step WHERE tenant_id = :tenantId AND user_id = :u`, { u: userId });
      if (!r.affectedRows) throw new BadRequestException('This person has not set up two-step login');
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'auth.two_step_reset', entityType: 'user', entityId: userId }, ctx);
    });
  }
}

@ApiTags('security')
@ApiBearerAuth()
@Controller({ path: 'auth/two-step', version: '1' })
export class TwoStepController {
  constructor(private readonly svc: TwoStepService) {}

  @Get() @AllowBeforeTwoStep()
  status(@CurrentUser() u: AuthUser) { return this.svc.status(u); }

  @Post('setup') @HttpCode(200) @AllowBeforeTwoStep()
  setup(@CurrentUser() u: AuthUser, @ReqContext() ctx: RequestContext) { return this.svc.setup(u, ctx); }

  @Post('confirm') @HttpCode(200) @AllowBeforeTwoStep()
  confirm(@CurrentUser() u: AuthUser, @Body() dto: CodeDto, @ReqContext() ctx: RequestContext) { return this.svc.confirm(u, dto.code, ctx); }

  @Post('disable') @HttpCode(204)
  disable(@CurrentUser() u: AuthUser, @Body() dto: DisableDto, @ReqContext() ctx: RequestContext) { return this.svc.disable(u, dto, ctx); }

  @Post('recovery-codes') @HttpCode(200)
  recovery(@CurrentUser() u: AuthUser, @Body() dto: CodeDto, @ReqContext() ctx: RequestContext) { return this.svc.newRecoveryCodes(u, dto.code, ctx); }
}

@ApiTags('security')
@ApiBearerAuth()
@Controller({ path: 'users', version: '1' })
export class UserTwoStepController {
  constructor(private readonly svc: TwoStepService) {}

  @Delete(':id/two-step') @HttpCode(204) @RequirePermissions('users:manage')
  reset(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.reset(u, id, ctx); }
}

export interface SecuritySettings {
  requireTwoStep: boolean; maskNumbers: boolean; autoScoreCalls: boolean;
  idleMinutes: number; ipAllowlist: string; passwordMinLength: number; passwordMaxAgeDays: number;
}

/** A company's security choices. Read by the pages that use them; written by an administrator. */
@Injectable()
export class SecurityService {
  constructor(private readonly db: Database, private readonly audit: AuditService) {}

  async read(tx: SqlRunner): Promise<SecuritySettings> {
    const [r] = await tx.query(`SELECT require_two_step, mask_numbers, auto_score_calls FROM security_settings WHERE tenant_id = :tenantId`);
    const p = await readPolicy(tx);
    return {
      requireTwoStep: !!r?.require_two_step, maskNumbers: !!r?.mask_numbers, autoScoreCalls: !!r?.auto_score_calls,
      idleMinutes: p.idleMinutes, ipAllowlist: p.allowlist.join('\n'), passwordMinLength: p.passwordMinLength, passwordMaxAgeDays: p.passwordMaxAgeDays,
    };
  }

  /** With the address this request comes from, so the screen can offer to put it on the list. */
  async get(actor: AuthUser, ctx: RequestContext) {
    return { ...(await this.db.withTenant(actor.tenantId, (tx) => this.read(tx))), yourAddress: normaliseIp(ctx.ip) };
  }

  save(actor: AuthUser, dto: SecuritySettingsDto, ctx: RequestContext) {
    let list: string[] | undefined;
    if (dto.ipAllowlist !== undefined) {
      const { entries, bad } = parseAllowlist(dto.ipAllowlist);
      if (bad.length) throw new BadRequestException(`These are not addresses or ranges: ${bad.slice(0, 5).join(', ')}`);
      if (entries.length > MAX_ALLOWLIST) throw new BadRequestException(`At most ${MAX_ALLOWLIST} addresses or ranges`);
      // the person saving must not lock themselves (and their session) out
      if (entries.length && !ipAllowed(entries, ctx.ip)) throw new BadRequestException(`Your own address (${normaliseIp(ctx.ip) ?? 'unknown'}) is not on the list. Add it, or you would be signed out.`);
      list = entries;
    }
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const before = await this.read(tx);
      const v = {
        idle: dto.idleMinutes ?? before.idleMinutes,
        ips: list !== undefined ? (list.length ? list.join('\n') : null) : (before.ipAllowlist || null),
        min: dto.passwordMinLength ?? before.passwordMinLength,
        age: dto.passwordMaxAgeDays ?? before.passwordMaxAgeDays,
      };
      await tx.execute(
        `INSERT INTO security_settings (tenant_id, require_two_step, mask_numbers, auto_score_calls, idle_minutes, ip_allowlist, password_min_length, password_max_age_days)
         VALUES (:tenantId, :r, :m, :a, :idle, :ips, :min, :age)
         ON DUPLICATE KEY UPDATE require_two_step = VALUES(require_two_step), mask_numbers = VALUES(mask_numbers), auto_score_calls = VALUES(auto_score_calls),
           idle_minutes = VALUES(idle_minutes), ip_allowlist = VALUES(ip_allowlist), password_min_length = VALUES(password_min_length), password_max_age_days = VALUES(password_max_age_days)`,
        { r: dto.requireTwoStep ? 1 : 0, m: dto.maskNumbers ? 1 : 0, a: dto.autoScoreCalls ? 1 : 0, ...v });
      const after = await this.read(tx);
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'security.settings_saved', entityType: 'security', entityId: actor.tenantId, metadata: { ...after, ipAllowlist: after.ipAllowlist ? after.ipAllowlist.split('\n').length : 0 } }, ctx);
      return { ...after, yourAddress: normaliseIp(ctx.ip) };
    });
  }
}

@ApiTags('security')
@ApiBearerAuth()
@Controller({ path: 'security', version: '1' })
export class SecurityController {
  constructor(private readonly svc: SecurityService) {}

  @Get('settings') @RequirePermissions('tenant:manage')
  get(@CurrentUser() u: AuthUser, @ReqContext() ctx: RequestContext) { return this.svc.get(u, ctx); }

  @Put('settings') @RequirePermissions('tenant:manage')
  save(@CurrentUser() u: AuthUser, @Body() dto: SecuritySettingsDto, @ReqContext() ctx: RequestContext) { return this.svc.save(u, dto, ctx); }
}
