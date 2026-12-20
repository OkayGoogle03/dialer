import { BadRequestException, ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { AuditService, normaliseIp } from '../audit/audit.service';
import type { AccessClaims, RequestContext } from '../common/auth/auth.types';
import { getDummyHash, hashPassword, verifyPassword } from '../common/crypto/password';
import { SecretsService } from '../common/crypto/secrets.service';
import { APP_CONFIG, AppConfig } from '../config/env';
import { Database, SqlRunner, UUID_RE } from '../database/database';
import { checkCode } from './two-step';
import { ADDRESS_REFUSED, assertPasswordRule, IDLE_MARGIN_MINUTES, ipAllowed, passwordExpired, readPolicy } from './policy';

export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MINUTES = 15;

export interface TokenPair {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: string;
}

interface UserRow {
  id: string;
  password_hash: string;
  status: string;
  failed_login_count: number;
  locked_until: Date | null;
}

const INVALID = 'Invalid credentials';
const CHALLENGE_MINUTES = 5;

/** After a right password for someone with two-step login: not a session, only the way to the second step. */
export interface TwoStepChallenge { twoStepRequired: true; challenge: string }

@Injectable()
export class AuthService {
  constructor(
    private readonly db: Database,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly secrets: SecretsService,
  ) {}

  private mac(body: string): string {
    return createHmac('sha256', createHash('sha256').update(`two-step:${this.config.jwtAccessSecret}`).digest()).update(body).digest('base64url');
  }

  /** Signed, short-lived, and not a JWT: it cannot be used as an access token, only for the second step. */
  private makeChallenge(tenantId: string, userId: string): string {
    const body = Buffer.from(JSON.stringify({ t: tenantId, u: userId, e: Date.now() + CHALLENGE_MINUTES * 60_000 })).toString('base64url');
    return `${body}.${this.mac(body)}`;
  }

  private readChallenge(challenge: string): { tenantId: string; userId: string } | null {
    const [body, mac] = challenge.split('.');
    if (!body || !mac) return null;
    const want = Buffer.from(this.mac(body));
    const got = Buffer.from(mac);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
    try {
      const c = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
      return UUID_RE.test(c.t) && UUID_RE.test(c.u) && Number(c.e) > Date.now() ? { tenantId: c.t, userId: c.u } : null;
    } catch { return null; }
  }

  async login(tenantSlug: string, email: string, password: string, ctx: RequestContext): Promise<TokenPair | TwoStepChallenge> {
    const tenant = await this.db.resolveTenant({ slug: tenantSlug });
    if (!tenant) {
      await verifyPassword(password, await getDummyHash());
      throw new UnauthorizedException(INVALID);
    }

    const outcome = await this.db.withTenant(tenant.id, async (tx) => {
      const [user] = await tx.query<UserRow>(
        `SELECT id, password_hash, status, failed_login_count, locked_until
           FROM users WHERE tenant_id = :tenantId AND email = :email AND deleted_at IS NULL FOR UPDATE`,
        { email: email.trim().toLowerCase() },
      );
      // a company that allows sign-in only from its own network: nothing else is checked from another address
      if (!ipAllowed((await readPolicy(tx)).allowlist, ctx.ip)) {
        await verifyPassword(password, await getDummyHash());
        if (user) await this.audit.log(tx, { actorUserId: user.id, action: 'auth.login_address_refused', entityType: 'user', entityId: user.id }, ctx);
        return { ok: false as const, reason: 'address' };
      }
      if (!user) {
        await verifyPassword(password, await getDummyHash());
        return { ok: false as const, reason: 'unknown_user' };
      }
      if (user.locked_until && user.locked_until.getTime() > Date.now()) {
        await this.audit.log(tx, { actorUserId: user.id, action: 'auth.login_locked', entityType: 'user', entityId: user.id }, ctx);
        return { ok: false as const, reason: 'locked' };
      }
      if (!(await verifyPassword(password, user.password_hash))) {
        const failed = user.failed_login_count + 1;
        const lock = failed >= MAX_FAILED_LOGINS;
        await tx.execute(
          `UPDATE users SET failed_login_count = :failed,
                  locked_until = IF(:lock, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL :mins MINUTE), locked_until)
            WHERE tenant_id = :tenantId AND id = :id`,
          { id: user.id, failed: lock ? 0 : failed, lock, mins: LOCKOUT_MINUTES },
        );
        await this.audit.log(tx, { actorUserId: user.id, action: 'auth.login_failed', entityType: 'user', entityId: user.id, metadata: { locked: lock } }, ctx);
        return { ok: false as const, reason: 'bad_password' };
      }
      if (user.status !== 'active') return { ok: false as const, reason: 'disabled' };
      if (tenant.status !== 'active') {
        await this.audit.log(tx, { actorUserId: user.id, action: 'auth.login_tenant_suspended', entityType: 'user', entityId: user.id }, ctx);
        return { ok: false as const, reason: 'tenant_suspended' };
      }
      // a right password is only the first step for someone who has two-step login: they get a short-lived challenge, not a session
      const [two] = await tx.query(`SELECT 1 AS x FROM user_two_step WHERE tenant_id = :tenantId AND user_id = :id AND confirmed_at IS NOT NULL`, { id: user.id });
      if (two) {
        await this.audit.log(tx, { actorUserId: user.id, action: 'auth.password_ok_two_step_needed', entityType: 'user', entityId: user.id }, ctx);
        return { ok: true as const, kind: 'challenge' as const, challenge: this.makeChallenge(tenant.id, user.id) };
      }
      await tx.execute(
        `UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND id = :id`,
        { id: user.id },
      );
      const tokens = await this.issueTokens(tx, tenant.id, user.id, randomUUID(), ctx);
      await this.audit.log(tx, { actorUserId: user.id, action: 'auth.login', entityType: 'user', entityId: user.id }, ctx);
      return { ok: true as const, kind: 'tokens' as const, tokens };
    });

    if (outcome.ok) return outcome.kind === 'challenge' ? { twoStepRequired: true, challenge: outcome.challenge } : outcome.tokens;
    if (outcome.reason === 'tenant_suspended') throw new ForbiddenException('Account suspended');
    if (outcome.reason === 'address') throw new ForbiddenException(ADDRESS_REFUSED);
    throw new UnauthorizedException(INVALID);
  }

  /** The second step: the code from the app (or a recovery code). Wrong codes count like wrong passwords and lock the account the same way. */
  async loginTwoStep(challenge: string, code: string, ctx: RequestContext): Promise<TokenPair> {
    const c = this.readChallenge(challenge);
    if (!c) throw new UnauthorizedException('This sign-in has expired. Enter your password again.');
    const outcome = await this.db.withTenant(c.tenantId, async (tx) => {
      const [user] = await tx.query<UserRow>(
        `SELECT id, password_hash, status, failed_login_count, locked_until FROM users WHERE tenant_id = :tenantId AND id = :id AND deleted_at IS NULL FOR UPDATE`, { id: c.userId });
      const [two] = await tx.query(`SELECT secret_enc, last_step, recovery_hashes FROM user_two_step WHERE tenant_id = :tenantId AND user_id = :id AND confirmed_at IS NOT NULL FOR UPDATE`, { id: c.userId });
      if (!user || !two || user.status !== 'active') return { ok: false as const };
      if (!ipAllowed((await readPolicy(tx)).allowlist, ctx.ip)) return { ok: false as const, address: true };
      if (user.locked_until && user.locked_until.getTime() > Date.now()) {
        await this.audit.log(tx, { actorUserId: user.id, action: 'auth.login_locked', entityType: 'user', entityId: user.id }, ctx);
        return { ok: false as const };
      }
      const right = checkCode(this.secrets.decrypt(two.secret_enc as string), Number(two.last_step), two.recovery_hashes, code);
      if (!right) {
        const failed = user.failed_login_count + 1;
        const lock = failed >= MAX_FAILED_LOGINS;
        await tx.execute(
          `UPDATE users SET failed_login_count = :failed, locked_until = IF(:lock, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL :mins MINUTE), locked_until) WHERE tenant_id = :tenantId AND id = :id`,
          { id: user.id, failed: lock ? 0 : failed, lock, mins: LOCKOUT_MINUTES });
        await this.audit.log(tx, { actorUserId: user.id, action: 'auth.two_step_failed', entityType: 'user', entityId: user.id, metadata: { locked: lock } }, ctx);
        return { ok: false as const };
      }
      await tx.execute(`UPDATE user_two_step SET last_step = :s, recovery_hashes = :h WHERE tenant_id = :tenantId AND user_id = :id`, { id: user.id, s: right.lastStep, h: JSON.stringify(right.recovery) });
      await tx.execute(`UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND id = :id`, { id: user.id });
      const tokens = await this.issueTokens(tx, c.tenantId, user.id, randomUUID(), ctx);
      await this.audit.log(tx, { actorUserId: user.id, action: 'auth.login', entityType: 'user', entityId: user.id, metadata: { twoStep: true, recoveryCodeUsed: right.recovery.length < JSON.parse(String(two.recovery_hashes ?? '[]')).length } }, ctx);
      return { ok: true as const, tokens };
    });
    if (!outcome.ok) throw 'address' in outcome ? new ForbiddenException(ADDRESS_REFUSED) : new UnauthorizedException('That code is not right');
    return outcome.tokens;
  }

  /**
   * A signed-in person changes their own password. A wrong current password counts like a wrong password at sign-in. Every other
   * session ends; this one continues with new tokens.
   */
  async changePassword(tenantId: string, userId: string, current: string, next: string, ctx: RequestContext): Promise<TokenPair> {
    if (current === next) throw new BadRequestException('The new password must be different from the current one');
    const hash = await hashPassword(next);
    const outcome = await this.db.withTenant(tenantId, async (tx) => {
      const [user] = await tx.query<UserRow>(
        `SELECT id, password_hash, status, failed_login_count, locked_until FROM users WHERE tenant_id = :tenantId AND id = :id AND deleted_at IS NULL FOR UPDATE`, { id: userId });
      if (!user || user.status !== 'active') return { ok: false as const, locked: false };
      assertPasswordRule(await readPolicy(tx), next);
      if (user.locked_until && user.locked_until.getTime() > Date.now()) return { ok: false as const, locked: true };
      if (!(await verifyPassword(current, user.password_hash))) {
        const failed = user.failed_login_count + 1;
        const lock = failed >= MAX_FAILED_LOGINS;
        await tx.execute(
          `UPDATE users SET failed_login_count = :failed, locked_until = IF(:lock, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL :mins MINUTE), locked_until) WHERE tenant_id = :tenantId AND id = :id`,
          { id: user.id, failed: lock ? 0 : failed, lock, mins: LOCKOUT_MINUTES });
        await this.audit.log(tx, { actorUserId: user.id, action: 'auth.password_change_failed', entityType: 'user', entityId: user.id, metadata: { locked: lock } }, ctx);
        return { ok: false as const, locked: lock };
      }
      await tx.execute(`UPDATE users SET password_hash = :h, password_changed_at = UTC_TIMESTAMP(3), failed_login_count = 0, locked_until = NULL WHERE tenant_id = :tenantId AND id = :id`, { id: user.id, h: hash });
      await tx.execute(`UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND user_id = :id AND revoked_at IS NULL`, { id: user.id });
      await this.audit.log(tx, { actorUserId: user.id, action: 'auth.password_changed', entityType: 'user', entityId: user.id }, ctx);
      return { ok: true as const, tokens: await this.issueTokens(tx, tenantId, user.id, randomUUID(), ctx) };
    });
    // the refusal is thrown after the transaction so the failed attempt and its count are kept
    if (!outcome.ok) throw new UnauthorizedException(outcome.locked ? 'Too many wrong passwords. Try again in 15 minutes.' : 'Your current password is not right');
    return outcome.tokens;
  }

  /**
   * Forgot password. There is no e-mail to send a link to, so this works for people who use two-step login: the code from their app
   * (or a recovery code) proves it is them. The same answer for every wrong detail, so it does not tell who has an account.
   * Wrong codes count like wrong passwords. Every session of the person ends.
   */
  async resetPasswordWithCode(tenantSlug: string, email: string, code: string, next: string, ctx: RequestContext): Promise<void> {
    const hash = await hashPassword(next); // always, so a reply takes as long whether or not the person exists
    const tenant = await this.db.resolveTenant({ slug: tenantSlug });
    const NOT_RIGHT = 'Those details are not right, or this account does not use two-step login';
    if (!tenant || tenant.status !== 'active') throw new UnauthorizedException(NOT_RIGHT);
    const ok = await this.db.withTenant(tenant.id, async (tx): Promise<boolean | 'address'> => {
      const policy = await readPolicy(tx);
      if (!ipAllowed(policy.allowlist, ctx.ip)) return 'address';
      assertPasswordRule(policy, next); // the company's rule, the same for everyone: it tells nothing about the account
      const [user] = await tx.query<UserRow>(
        `SELECT id, password_hash, status, failed_login_count, locked_until FROM users WHERE tenant_id = :tenantId AND email = :email AND deleted_at IS NULL FOR UPDATE`,
        { email: email.trim().toLowerCase() });
      if (!user || user.status !== 'active') return false;
      const [two] = await tx.query(`SELECT secret_enc, last_step, recovery_hashes FROM user_two_step WHERE tenant_id = :tenantId AND user_id = :id AND confirmed_at IS NOT NULL FOR UPDATE`, { id: user.id });
      if (!two) return false;
      if (user.locked_until && user.locked_until.getTime() > Date.now()) {
        await this.audit.log(tx, { actorUserId: user.id, action: 'auth.login_locked', entityType: 'user', entityId: user.id }, ctx);
        return false;
      }
      const right = checkCode(this.secrets.decrypt(two.secret_enc as string), Number(two.last_step), two.recovery_hashes, code);
      if (!right) {
        const failed = user.failed_login_count + 1;
        const lock = failed >= MAX_FAILED_LOGINS;
        await tx.execute(
          `UPDATE users SET failed_login_count = :failed, locked_until = IF(:lock, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL :mins MINUTE), locked_until) WHERE tenant_id = :tenantId AND id = :id`,
          { id: user.id, failed: lock ? 0 : failed, lock, mins: LOCKOUT_MINUTES });
        await this.audit.log(tx, { actorUserId: user.id, action: 'auth.password_reset_failed', entityType: 'user', entityId: user.id, metadata: { locked: lock } }, ctx);
        return false;
      }
      await tx.execute(`UPDATE user_two_step SET last_step = :s, recovery_hashes = :h WHERE tenant_id = :tenantId AND user_id = :id`, { id: user.id, s: right.lastStep, h: JSON.stringify(right.recovery) });
      await tx.execute(`UPDATE users SET password_hash = :h, password_changed_at = UTC_TIMESTAMP(3), failed_login_count = 0, locked_until = NULL WHERE tenant_id = :tenantId AND id = :id`, { id: user.id, h: hash });
      await tx.execute(`UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND user_id = :id AND revoked_at IS NULL`, { id: user.id });
      await this.audit.log(tx, { actorUserId: user.id, action: 'auth.password_reset_with_code', entityType: 'user', entityId: user.id }, ctx);
      return true;
    });
    if (ok === 'address') throw new ForbiddenException(ADDRESS_REFUSED);
    if (!ok) throw new UnauthorizedException(NOT_RIGHT);
  }

  /**
   * Signs in someone whose e-mail address Google or Microsoft has just vouched for. The same rules as after a right password:
   * an existing active user, the company's address list, two-step login. A password lock-out does not block this way in.
   */
  async signInVerified(tenantSlug: string, email: string, provider: string, ctx: RequestContext): Promise<TokenPair | TwoStepChallenge> {
    const tenant = await this.db.resolveTenant({ slug: tenantSlug });
    if (!tenant || tenant.status !== 'active') throw new UnauthorizedException(INVALID);
    const out = await this.db.withTenant(tenant.id, async (tx) => {
      const [user] = await tx.query<UserRow>(
        `SELECT id, status FROM users WHERE tenant_id = :tenantId AND email = :email AND deleted_at IS NULL FOR UPDATE`, { email: email.trim().toLowerCase() });
      if (!user || user.status !== 'active') return null;
      if (!ipAllowed((await readPolicy(tx)).allowlist, ctx.ip)) {
        await this.audit.log(tx, { actorUserId: user.id, action: 'auth.login_address_refused', entityType: 'user', entityId: user.id }, ctx);
        return null;
      }
      const [two] = await tx.query(`SELECT 1 AS x FROM user_two_step WHERE tenant_id = :tenantId AND user_id = :id AND confirmed_at IS NOT NULL`, { id: user.id });
      if (two) return { twoStepRequired: true as const, challenge: this.makeChallenge(tenant.id, user.id) };
      await tx.execute(`UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND id = :id`, { id: user.id });
      const tokens = await this.issueTokens(tx, tenant.id, user.id, randomUUID(), ctx);
      await this.audit.log(tx, { actorUserId: user.id, action: 'auth.login', entityType: 'user', entityId: user.id, metadata: { provider } }, ctx);
      return tokens;
    });
    if (!out) throw new UnauthorizedException(INVALID);
    return out;
  }

  /** A one-time link for an active user, or null (no such person, or three already asked for in the past hour). */
  async createResetLink(tenantSlug: string, email: string, ctx: RequestContext): Promise<{ token: string; email: string } | null> {
    const tenant = await this.db.resolveTenant({ slug: tenantSlug });
    if (!tenant || tenant.status !== 'active') return null;
    return this.db.withTenant(tenant.id, async (tx) => {
      const address = email.trim().toLowerCase();
      const [user] = await tx.query<UserRow>(`SELECT id, status FROM users WHERE tenant_id = :tenantId AND email = :email AND deleted_at IS NULL FOR UPDATE`, { email: address });
      if (!user || user.status !== 'active' || !ipAllowed((await readPolicy(tx)).allowlist, ctx.ip)) return null;
      const [recent] = await tx.query(`SELECT COUNT(*) AS n FROM password_reset_links WHERE tenant_id = :tenantId AND user_id = :u AND created_at > DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 60 MINUTE)`, { u: user.id });
      if (Number(recent.n) >= 3) return null;
      const id = randomUUID();
      const secret = randomBytes(32).toString('base64url');
      await tx.execute(`INSERT INTO password_reset_links (id, tenant_id, user_id, token_hash, expires_at) VALUES (:id, :tenantId, :u, :h, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 30 MINUTE))`,
        { id, u: user.id, h: sha256(secret) });
      await this.audit.log(tx, { actorUserId: user.id, action: 'auth.password_link_sent', entityType: 'user', entityId: user.id }, ctx);
      return { token: `${id}.${secret}`, email: address };
    });
  }

  /** Sets the password from an e-mailed link. The link works once; every session ends; two-step login still applies at sign-in. */
  async resetPasswordWithLink(tenantSlug: string, token: string, next: string, ctx: RequestContext): Promise<void> {
    const GONE = 'This link is not valid any more. Ask for a new one.';
    const hash = await hashPassword(next);
    const [id, secret] = token.split('.');
    const tenant = await this.db.resolveTenant({ slug: tenantSlug });
    if (!tenant || tenant.status !== 'active' || !id || !UUID_RE.test(id) || !secret) throw new UnauthorizedException(GONE);
    const ok = await this.db.withTenant(tenant.id, async (tx) => {
      const policy = await readPolicy(tx);
      if (!ipAllowed(policy.allowlist, ctx.ip)) return 'address';
      const [link] = await tx.query<{ user_id: string; token_hash: string }>(
        `SELECT user_id, token_hash FROM password_reset_links WHERE tenant_id = :tenantId AND id = :id AND used_at IS NULL AND expires_at > UTC_TIMESTAMP(3) FOR UPDATE`, { id });
      if (!link || !safeEqualHex(link.token_hash, sha256(secret))) return 'gone';
      const [user] = await tx.query<UserRow>(`SELECT id, status FROM users WHERE tenant_id = :tenantId AND id = :u AND deleted_at IS NULL FOR UPDATE`, { u: link.user_id });
      if (!user || user.status !== 'active') return 'gone';
      assertPasswordRule(policy, next);
      await tx.execute(`UPDATE password_reset_links SET used_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND user_id = :u AND used_at IS NULL`, { u: user.id });
      await tx.execute(`UPDATE users SET password_hash = :h, password_changed_at = UTC_TIMESTAMP(3), failed_login_count = 0, locked_until = NULL WHERE tenant_id = :tenantId AND id = :id`, { id: user.id, h: hash });
      await tx.execute(`UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND user_id = :id AND revoked_at IS NULL`, { id: user.id });
      await this.audit.log(tx, { actorUserId: user.id, action: 'auth.password_reset_with_link', entityType: 'user', entityId: user.id }, ctx);
      return 'done';
    });
    if (ok === 'address') throw new ForbiddenException(ADDRESS_REFUSED);
    if (ok !== 'done') throw new UnauthorizedException(GONE);
  }

  async refresh(rawToken: string, ctx: RequestContext): Promise<TokenPair> {
    const parsed = parseRefreshToken(rawToken);
    if (!parsed) throw new UnauthorizedException('Invalid refresh token');
    // tenantId in the token is only a lookup hint: the row must exist in that tenant AND the secret must match.
    const result = await this.db.withTenant(parsed.tenantId, async (tx) => {
      const [row] = await tx.query<{ id: string; user_id: string; family_id: string; token_hash: string; expires_at: Date; rotated_at: Date | null; revoked_at: Date | null; age_s: number }>(
        `SELECT id, user_id, family_id, token_hash, expires_at, rotated_at, revoked_at, TIMESTAMPDIFF(SECOND, created_at, UTC_TIMESTAMP(3)) AS age_s
           FROM refresh_tokens WHERE tenant_id = :tenantId AND id = :id FOR UPDATE`,
        { id: parsed.tokenId },
      );
      if (!row || !safeEqualHex(row.token_hash, sha256(parsed.secret))) return { ok: false as const };

      const revokeFamily = () =>
        tx.execute(`UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND family_id = :f AND revoked_at IS NULL`, { f: row.family_id });

      if (row.rotated_at || row.revoked_at) {
        await revokeFamily(); // reuse of a rotated/revoked token => assume theft
        await this.audit.log(tx, { actorUserId: row.user_id, action: 'auth.refresh_reuse_detected', entityType: 'user', entityId: row.user_id }, ctx);
        return { ok: false as const };
      }
      if (row.expires_at.getTime() <= Date.now()) return { ok: false as const };

      const [user] = await tx.query<{ status: string; tenant_status: string }>(
        `SELECT u.status, t.status AS tenant_status
           FROM users u JOIN tenants t ON t.id = u.tenant_id AND t.id = :tenantId
          WHERE u.tenant_id = :tenantId AND u.id = :uid AND u.deleted_at IS NULL`,
        { uid: row.user_id },
      );
      if (!user || user.status !== 'active' || user.tenant_status !== 'active') {
        await revokeFamily();
        return { ok: false as const };
      }
      const policy = await readPolicy(tx);
      if (!ipAllowed(policy.allowlist, ctx.ip)) {
        await this.audit.log(tx, { actorUserId: row.user_id, action: 'auth.refresh_address_refused', entityType: 'user', entityId: row.user_id }, ctx);
        return { ok: false as const };
      }
      // an open browser renews the session at least every few minutes while someone uses it; one that stopped (closed, asleep) is ended
      // measured by the database clock, the same one that stamped the token
      if (policy.idleMinutes > 0 && Number(row.age_s) > (policy.idleMinutes + IDLE_MARGIN_MINUTES) * 60) {
        await revokeFamily();
        await this.audit.log(tx, { actorUserId: row.user_id, action: 'auth.session_idle_ended', entityType: 'user', entityId: row.user_id }, ctx);
        return { ok: false as const };
      }
      await tx.execute(`UPDATE refresh_tokens SET rotated_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND id = :id`, { id: row.id });
      return { ok: true as const, tokens: await this.issueTokens(tx, parsed.tenantId, row.user_id, row.family_id, ctx) };
    });
    if (!result.ok) throw new UnauthorizedException('Invalid refresh token');
    return result.tokens;
  }

  async logout(rawToken: string | undefined, ctx: RequestContext): Promise<void> {
    const parsed = rawToken ? parseRefreshToken(rawToken) : null;
    if (!parsed) return;
    await this.db.withTenant(parsed.tenantId, async (tx) => {
      const [row] = await tx.query<{ family_id: string; user_id: string; token_hash: string }>(
        `SELECT family_id, user_id, token_hash FROM refresh_tokens WHERE tenant_id = :tenantId AND id = :id`, { id: parsed.tokenId });
      if (!row || !safeEqualHex(row.token_hash, sha256(parsed.secret))) return;
      await tx.execute(`UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND family_id = :f AND revoked_at IS NULL`, { f: row.family_id });
      await this.audit.log(tx, { actorUserId: row.user_id, action: 'auth.logout', entityType: 'user', entityId: row.user_id }, ctx);
    });
  }

  private async issueTokens(tx: SqlRunner, tenantId: string, userId: string, familyId: string, ctx: RequestContext): Promise<TokenPair> {
    const roles = await tx.query<{ key: string }>(
      `SELECT r.\`key\` FROM user_roles ur JOIN roles r ON r.id = ur.role_id AND r.tenant_id = :tenantId AND r.record_status = 1
        WHERE ur.tenant_id = :tenantId AND ur.user_id = :uid ORDER BY r.\`key\``,
      { uid: userId },
    );
    const perms = await tx.query<{ permission_key: string }>(
      `SELECT DISTINCT rp.permission_key FROM user_roles ur
         JOIN role_permissions rp ON rp.role_id = ur.role_id AND rp.tenant_id = :tenantId
        WHERE ur.tenant_id = :tenantId AND ur.user_id = :uid ORDER BY rp.permission_key`,
      { uid: userId },
    );
    // Platform admin status comes only from platform_admins (writable solely by the platform DB user).
    const pa = await tx.query(
      `SELECT 1 FROM platform_admins pa JOIN tenants t ON t.id = pa.tenant_id AND t.id = :tenantId AND t.is_platform = 1
        WHERE pa.tenant_id = :tenantId AND pa.user_id = :uid`,
      { uid: userId },
    );
    // A platform super admin is a different kind of account from a tenant user: it carries NO tenant permissions, only the
    // platform flag (platform routes additionally re-check platform_admins on every request). Tenant users never get `pa`.
    const isPlatformAdmin = pa.length > 0;
    // a company that requires two-step login: someone who has not set it up gets a session that can only do the setup
    const [policy] = await tx.query(`SELECT require_two_step FROM security_settings WHERE tenant_id = :tenantId`);
    const [enrolled] = await tx.query(`SELECT 1 AS x FROM user_two_step WHERE tenant_id = :tenantId AND user_id = :uid AND confirmed_at IS NOT NULL`, { uid: userId });
    const mustSetUp = !!policy?.require_two_step && !enrolled;
    // a company that asks for a new password every so many days: an older one gives a session that can only change it
    const [pw] = await tx.query(`SELECT COALESCE(password_changed_at, created_at) AS changed FROM users WHERE tenant_id = :tenantId AND id = :uid`, { uid: userId });
    const mustChange = !isPlatformAdmin && passwordExpired(await readPolicy(tx), (pw?.changed as Date | undefined) ?? null);
    const limits = { fam: familyId, ...(mustSetUp ? { s2: true } : {}), ...(mustChange ? { pw: true } : {}) };
    const claims: AccessClaims = isPlatformAdmin
      ? { sub: userId, tid: tenantId, roles: ['platform_admin'], perms: [], pa: true, ...limits }
      : { sub: userId, tid: tenantId, roles: roles.map((r) => r.key), perms: perms.map((p) => p.permission_key), ...limits };
    const accessToken = await this.jwt.signAsync(claims, { expiresIn: this.config.jwtAccessTtlSeconds, algorithm: 'HS256' });

    const tokenId = randomUUID();
    const secret = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + this.config.refreshTtlDays * 86_400_000);
    await tx.execute(
      `INSERT INTO refresh_tokens (id, tenant_id, user_id, family_id, token_hash, expires_at, user_agent, ip_address)
       VALUES (:id, :tenantId, :uid, :family, :hash, :expires, :ua, :ip)`,
      { id: tokenId, uid: userId, family: familyId, hash: sha256(secret), expires: expiresAt, ua: ctx.userAgent ?? null, ip: normaliseIp(ctx.ip) },
    );
    return {
      accessToken,
      accessTokenExpiresIn: this.config.jwtAccessTtlSeconds,
      refreshToken: `${tenantId}.${tokenId}.${secret}`,
      refreshTokenExpiresAt: expiresAt.toISOString(),
    };
  }
}

function sha256(v: string): string {
  return createHash('sha256').update(v).digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export function parseRefreshToken(raw: string): { tenantId: string; tokenId: string; secret: string } | null {
  const parts = raw.split('.');
  if (parts.length !== 3) return null;
  const [tenantId, tokenId, secret] = parts;
  if (!UUID_RE.test(tenantId) || !UUID_RE.test(tokenId) || !/^[A-Za-z0-9_-]{40,60}$/.test(secret)) return null;
  return { tenantId, tokenId, secret };
}
