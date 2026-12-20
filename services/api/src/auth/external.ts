/**
 * The two ways in that need an outside account: "Sign in with Google / Microsoft" and a password link by e-mail.
 * Both are off until their settings exist (see docs/account-setup.md). Neither creates accounts: the person must already be a user.
 */
import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, Post, Query, Req, Res } from '@nestjs/common';
import { ApiProperty, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PASSWORD_MAX, PASSWORD_MIN } from '@dialer/validation';
import { IsEmail, IsString, Length, Matches, MaxLength } from 'class-validator';
import type { Request, Response } from 'express';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { RequestContext } from '../common/auth/auth.types';
import { Public, ReqContext } from '../common/auth/decorators';
import { APP_CONFIG, AppConfig } from '../config/env';
import { REFRESH_COOKIE, readCookie } from './auth.controller';
import { AuthService } from './auth.service';
import { MailService } from './mail.service';

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const STATE_COOKIE = 'dialer_sso';
const STATE_PATH = '/api/v1/auth/sso';
const STATE_MINUTES = 10;
type Provider = 'google' | 'microsoft';

export class ResetLinkDto {
  @ApiProperty() @IsString() @Matches(SLUG) tenant: string;
  @ApiProperty() @IsEmail() @MaxLength(254) email: string;
}
export class ResetWithLinkDto {
  @ApiProperty() @IsString() @Matches(SLUG) tenant: string;
  @ApiProperty() @IsString() @Length(60, 120) token: string;
  @ApiProperty({ minLength: PASSWORD_MIN })
  @IsString() @Length(PASSWORD_MIN, PASSWORD_MAX)
  @Matches(/[a-zA-Z]/, { message: 'password must contain a letter' })
  @Matches(/[0-9]/, { message: 'password must contain a digit' })
  newPassword: string;
}

interface State { t: string; p: Provider; s: string; n: string; v: string; e: number }
const b64 = (v: Buffer) => v.toString('base64url');

export interface Claims { iss?: string; aud?: string; exp?: number; nonce?: string; email?: string; email_verified?: boolean | string; preferred_username?: string; tid?: string; hd?: string }

/**
 * The e-mail address a provider vouches for, or null when the token is not one to act on. The token comes straight from the
 * provider's token address over TLS in exchange for a one-time code, so its issuer is known; what it says is still checked.
 */
export function emailFromClaims(provider: Provider, c: Claims, want: { clientId: string; nonce: string; tenant?: string }, nowMs = Date.now()): string | null {
  if (c.aud !== want.clientId || c.nonce !== want.nonce || !c.exp || c.exp * 1000 <= nowMs) return null;
  if (provider === 'google') {
    if (c.iss !== 'https://accounts.google.com' && c.iss !== 'accounts.google.com') return null;
    // Google answers for an address only when it hosts it: Gmail, or a Workspace domain (the hd claim)
    if (!c.email || !(c.email_verified === true || c.email_verified === 'true')) return null;
    return c.hd || c.email.toLowerCase().endsWith('@gmail.com') ? c.email : null;
  }
  if (c.tid?.toLowerCase() !== want.tenant || c.iss !== `https://login.microsoftonline.com/${want.tenant}/v2.0`) return null;
  const email = c.email ?? c.preferred_username;
  return email && email.includes('@') ? email : null;
}

@ApiTags('auth')
@Controller({ path: 'auth', version: '1' })
export class ExternalAuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly mail: MailService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Which extra ways in this installation offers, so the sign-in screen shows only those. */
  @Public()
  @Get('options')
  options() {
    const on = !!this.config.publicUrl;
    return { google: on && !!this.config.oauth.google, microsoft: on && !!this.config.oauth.microsoft, emailLink: on && this.mail.enabled };
  }

  private provider(name: string) {
    const p = name === 'google' || name === 'microsoft' ? (name as Provider) : null;
    const keys = p && this.config.publicUrl ? this.config.oauth[p] : undefined;
    if (!p || !keys) throw new NotFoundException('That way of signing in is not set up');
    const stub = this.config.oauth.stubUrl;
    const tenant = p === 'microsoft' ? this.config.oauth.microsoft!.tenant : undefined;
    const base = `https://login.microsoftonline.com/${tenant}/oauth2/v2.0`;
    return {
      p, keys, tenant,
      redirectUri: `${this.config.publicUrl}${STATE_PATH}/${p}/callback`,
      authorizeUrl: p === 'google' ? 'https://accounts.google.com/o/oauth2/v2/auth' : `${base}/authorize`,
      tokenUrl: stub ? `${stub}/${p}/token` : p === 'google' ? 'https://oauth2.googleapis.com/token' : `${base}/token`,
    };
  }

  private sign(body: string): string {
    return createHmac('sha256', createHash('sha256').update(`sso:${this.config.jwtAccessSecret}`).digest()).update(body).digest('base64url');
  }

  private readState(raw: string | undefined): State | null {
    const [body, mac] = (raw ?? '').split('.');
    if (!body || !mac) return null;
    const want = Buffer.from(this.sign(body));
    const got = Buffer.from(mac);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
    try {
      const s = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as State;
      return s.e > Date.now() ? s : null;
    } catch { return null; }
  }

  /** Sends the browser to the provider. A signed, short-lived cookie ties the answer to this browser (state, nonce, PKCE). */
  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Get('sso/:provider/start')
  start(@Param('provider') name: string, @Query('tenant') tenant: string, @Res() res: Response) {
    const cfg = this.provider(name);
    if (!SLUG.test(tenant ?? '')) throw new NotFoundException('Enter your company ID first');
    const state: State = { t: tenant, p: cfg.p, s: b64(randomBytes(24)), n: b64(randomBytes(24)), v: b64(randomBytes(32)), e: Date.now() + STATE_MINUTES * 60_000 };
    const body = b64(Buffer.from(JSON.stringify(state)));
    // Lax, not Strict: the provider sends the browser back from its own site, and the cookie must come with it
    res.cookie(STATE_COOKIE, `${body}.${this.sign(body)}`, { httpOnly: true, secure: this.config.nodeEnv === 'production', sameSite: 'lax', path: STATE_PATH, maxAge: STATE_MINUTES * 60_000 });
    const q = new URLSearchParams({
      client_id: cfg.keys.clientId, redirect_uri: cfg.redirectUri, response_type: 'code', scope: 'openid email profile',
      state: state.s, nonce: state.n, code_challenge: b64(createHash('sha256').update(state.v).digest()), code_challenge_method: 'S256', prompt: 'select_account',
    });
    res.redirect(302, `${cfg.authorizeUrl}?${q.toString()}`);
  }

  /** The provider's answer. Whatever happens, the browser ends up back on this site; the reason for a refusal is not put in the address. */
  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Get('sso/:provider/callback')
  async callback(@Param('provider') name: string, @Query('code') code: string, @Query('state') got: string, @Req() req: Request, @ReqContext() ctx: RequestContext, @Res() res: Response) {
    const cfg = this.provider(name);
    res.clearCookie(STATE_COOKIE, { path: STATE_PATH });
    const back = (hash: string) => res.redirect(302, `${this.config.publicUrl}/login#${hash}`);
    const state = this.readState(readCookie(req, STATE_COOKIE));
    if (!state || state.p !== cfg.p || state.s !== got || typeof code !== 'string' || !code || code.length > 4000) return back('sso=expired');
    try {
      const reply = await fetch(cfg.tokenUrl, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: cfg.redirectUri, client_id: cfg.keys.clientId, client_secret: cfg.keys.clientSecret, code_verifier: state.v }),
      });
      const json = (await reply.json()) as { id_token?: string };
      const payload = reply.ok && json.id_token ? json.id_token.split('.')[1] : undefined;
      if (!payload) return back('sso=failed');
      const email = emailFromClaims(cfg.p, JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Claims, { clientId: cfg.keys.clientId, nonce: state.n, tenant: cfg.tenant });
      if (!email) return back('sso=failed');
      const only = cfg.p === 'microsoft' ? this.config.oauth.microsoft!.companies : null;
      if (only && !only.includes(state.t)) return back('sso=failed');
      const result = await this.auth.signInVerified(state.t, email, cfg.p, ctx);
      // someone with two-step login still has to give the code; the fragment is never sent to any server
      if ('twoStepRequired' in result) return back(`two-step=${result.challenge}`);
      res.cookie(REFRESH_COOKIE, result.refreshToken, { httpOnly: true, secure: this.config.nodeEnv === 'production', sameSite: 'strict', path: '/api/v1/auth', expires: new Date(result.refreshTokenExpiresAt) });
      return res.redirect(302, `${this.config.publicUrl}/`);
    } catch {
      return back('sso=failed');
    }
  }

  /** Always the same answer after about the same time, so it does not tell who has an account. */
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('password-link')
  @HttpCode(204)
  async sendLink(@Body() dto: ResetLinkDto, @ReqContext() ctx: RequestContext) {
    if (!this.options().emailLink) throw new NotFoundException('Password links by e-mail are not set up');
    const wait = new Promise((r) => setTimeout(r, this.config.nodeEnv === 'production' ? 3000 : 0));
    try {
      const link = await this.auth.createResetLink(dto.tenant, dto.email, ctx);
      if (link) {
        const url = `${this.config.publicUrl}/reset-password?tenant=${encodeURIComponent(dto.tenant)}#${link.token}`;
        await this.mail.send(link.email, 'Set a new Dialer password',
          `Someone asked to set a new password for your Dialer account.\n\nOpen this link within 30 minutes (it works once):\n${url}\n\nIf you did not ask for this, ignore this message: your password has not changed.\n`);
      }
    } catch {
      // a mail or database problem must not answer differently for a real account; it shows in the server's own health checks
    }
    await wait;
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('password-link/use')
  @HttpCode(204)
  async useLink(@Body() dto: ResetWithLinkDto, @ReqContext() ctx: RequestContext) {
    await this.auth.resetPasswordWithLink(dto.tenant, dto.token, dto.newPassword, ctx);
  }
}
