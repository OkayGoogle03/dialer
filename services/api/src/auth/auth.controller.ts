import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { AllowBeforeTwoStep, CurrentUser, Public, ReqContext } from '../common/auth/decorators';
import { APP_CONFIG, AppConfig } from '../config/env';
import { Database } from '../database/database';
import { AuthService, TokenPair } from './auth.service';
import { readPolicy } from './policy';
import { ChangePasswordDto, LoginDto, RefreshDto, ResetPasswordDto, TwoStepLoginDto } from './dto/auth.dto';

export const REFRESH_COOKIE = 'dialer_rt';
const COOKIE_PATH = '/api/v1/auth';

@ApiTags('auth')
@Controller({ path: 'auth', version: '1' })
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @ReqContext() ctx: RequestContext, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.login(dto.tenant, dto.email, dto.password, ctx);
    if ('twoStepRequired' in result) return result; // the second step follows; no session yet
    return this.deliver(result, dto.refreshTokenDelivery ?? 'cookie', res);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login/two-step')
  @HttpCode(200)
  async loginTwoStep(@Body() dto: TwoStepLoginDto, @ReqContext() ctx: RequestContext, @Res({ passthrough: true }) res: Response) {
    const tokens = await this.auth.loginTwoStep(dto.challenge, dto.code, ctx);
    return this.deliver(tokens, dto.refreshTokenDelivery ?? 'cookie', res);
  }

  /** Change your own password. Other sessions end; this one gets new tokens. */
  @ApiBearerAuth()
  @AllowBeforeTwoStep()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('password')
  @HttpCode(200)
  async changePassword(@CurrentUser() u: AuthUser, @Body() dto: ChangePasswordDto, @ReqContext() ctx: RequestContext, @Res({ passthrough: true }) res: Response) {
    const tokens = await this.auth.changePassword(u.tenantId, u.userId, dto.currentPassword, dto.newPassword, ctx);
    return this.deliver(tokens, 'cookie', res);
  }

  /** Forgot password, with the code from the authenticator app. */
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('password-reset')
  @HttpCode(204)
  async resetPassword(@Body() dto: ResetPasswordDto, @ReqContext() ctx: RequestContext) {
    await this.auth.resetPasswordWithCode(dto.tenant, dto.email, dto.code, dto.newPassword, ctx);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Body() dto: RefreshDto, @Req() req: Request, @ReqContext() ctx: RequestContext, @Res({ passthrough: true }) res: Response) {
    const fromCookie = readCookie(req, REFRESH_COOKIE);
    const raw = dto.refreshToken ?? fromCookie ?? '';
    const tokens = await this.auth.refresh(raw, ctx);
    return this.deliver(tokens, dto.refreshToken ? (dto.refreshTokenDelivery ?? 'body') : 'cookie', res);
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Body() dto: RefreshDto, @Req() req: Request, @ReqContext() ctx: RequestContext, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(dto.refreshToken ?? readCookie(req, REFRESH_COOKIE), ctx);
    res.clearCookie(REFRESH_COOKIE, { path: COOKIE_PATH });
  }

  @ApiBearerAuth()
  @Get('me')
  @AllowBeforeTwoStep()
  async me(@CurrentUser() user: AuthUser) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const [row] = await tx.query<{ id: string; email: string; display_name: string; status: string }>(
        `SELECT id, email, display_name, status FROM users WHERE tenant_id = :tenantId AND id = :id AND deleted_at IS NULL`, { id: user.userId });
      const [tenant] = await tx.query(`SELECT id, slug, name FROM tenants WHERE id = :tenantId`);
      const [sec] = await tx.query(`SELECT require_two_step, mask_numbers FROM security_settings WHERE tenant_id = :tenantId`);
      const policy = await readPolicy(tx);
      const [two] = await tx.query(`SELECT 1 AS x FROM user_two_step WHERE tenant_id = :tenantId AND user_id = :id AND confirmed_at IS NOT NULL`, { id: user.userId });
      const [branding] = await tx.query(
        `SELECT product_name AS productName, logo_url AS logoUrl, primary_color AS primaryColor, secondary_color AS secondaryColor,
                accent_color AS accentColor FROM tenant_branding WHERE tenant_id = :tenantId`);
      return {
        user: row && { id: row.id, email: row.email, displayName: row.display_name, status: row.status },
        tenant,
        branding: branding ?? null,
        roles: user.roles,
        permissions: [...user.permissions].sort(),
        isPlatformAdmin: user.isPlatformAdmin,
        twoStep: { enabled: !!two, required: !!sec?.require_two_step, setupRequired: user.twoStepSetupRequired === true },
        // the people who see every agent's calls always see full numbers
        maskNumbers: !!sec?.mask_numbers && !user.permissions.has('calls:read_all') && !user.isPlatformAdmin,
        // the browser signs the person out after this many minutes without activity (0 = never)
        idleMinutes: policy.idleMinutes,
        password: { minLength: policy.passwordMinLength, maxAgeDays: policy.passwordMaxAgeDays, changeRequired: user.passwordChangeRequired === true },
      };
    });
  }

  private deliver(tokens: TokenPair, mode: 'cookie' | 'body', res: Response) {
    const { refreshToken, ...rest } = tokens;
    if (mode === 'body') return { ...rest, refreshToken };
    res.cookie(REFRESH_COOKIE, refreshToken, {
      httpOnly: true,
      secure: this.config.nodeEnv === 'production',
      sameSite: 'strict',
      path: COOKIE_PATH,
      expires: new Date(tokens.refreshTokenExpiresAt),
    });
    return rest;
  }
}

export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0 && part.slice(0, idx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}
