import { BadRequestException, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/auth/auth.types';
import { CurrentUser, ReqContext } from '../common/auth/decorators';
import { Database } from '../database/database';

export interface SessionView {
  id: string;
  /** the device this list is being looked at on */
  current: boolean;
  device: string;
  userAgent: string | null;
  ip: string | null;
  signedInAt: string;
  /** when the session was last renewed: the browser does that every few minutes while it is open */
  lastActiveAt: string;
}

/** "Chrome on Windows" from a browser's user agent; good enough to recognise one's own devices. */
export function describeDevice(ua: string | null): string {
  if (!ua) return 'Unknown device';
  const app = /Electron\//.test(ua) ? 'Dialer desktop app'
    : /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox'
    : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /curl|node|axios|python/i.test(ua) ? 'A program' : 'A browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone or iPad'
    : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${app} on ${os}` : app;
}

/** A person's own signed-in devices: each sign-in is one session until it is signed out or expires. */
@Injectable()
export class SessionsService {
  constructor(private readonly db: Database, private readonly audit: AuditService) {}

  list(actor: AuthUser): Promise<SessionView[]> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      // the live token of each session: not yet replaced by a newer one, not signed out, not expired
      const live = await tx.query<{ family_id: string; user_agent: string | null; ip_address: string | null; created_at: Date }>(
        `SELECT family_id, user_agent, ip_address, created_at FROM refresh_tokens
          WHERE tenant_id = :tenantId AND user_id = :u AND rotated_at IS NULL AND revoked_at IS NULL AND expires_at > UTC_TIMESTAMP(3)
          ORDER BY created_at DESC LIMIT 50`, { u: actor.userId });
      if (!live.length) return [];
      const first = await tx.query<{ family_id: string; first_at: Date }>(
        `SELECT family_id, MIN(created_at) AS first_at FROM refresh_tokens WHERE tenant_id = :tenantId AND user_id = :u AND family_id IN (:f) GROUP BY family_id`,
        { u: actor.userId, f: live.map((r) => r.family_id) });
      const since = new Map(first.map((r) => [r.family_id, r.first_at]));
      return live
        .map((r) => ({
          id: r.family_id, current: r.family_id === actor.familyId, device: describeDevice(r.user_agent), userAgent: r.user_agent, ip: r.ip_address,
          signedInAt: (since.get(r.family_id) ?? r.created_at).toISOString(), lastActiveAt: r.created_at.toISOString(),
        }))
        .sort((a, b) => Number(b.current) - Number(a.current) || b.lastActiveAt.localeCompare(a.lastActiveAt));
    });
  }

  /** Signs one of the person's own devices out. */
  end(actor: AuthUser, familyId: string, ctx: RequestContext): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const r = await tx.execute(`UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND user_id = :u AND family_id = :f AND revoked_at IS NULL`,
        { u: actor.userId, f: familyId });
      if (!r.affectedRows) throw new NotFoundException('That device is not signed in');
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'auth.session_ended', entityType: 'user', entityId: actor.userId, metadata: { session: familyId } }, ctx);
    });
  }

  /** Signs every other device out; this one stays signed in. */
  endOthers(actor: AuthUser, ctx: RequestContext): Promise<{ ended: number }> {
    // a token from before sessions were listed does not say which one is this device
    if (!actor.familyId) throw new BadRequestException('Sign out and sign in again first, then try once more');
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const [{ n }] = await tx.query(`SELECT COUNT(DISTINCT family_id) AS n FROM refresh_tokens
          WHERE tenant_id = :tenantId AND user_id = :u AND family_id <> :f AND rotated_at IS NULL AND revoked_at IS NULL AND expires_at > UTC_TIMESTAMP(3)`,
        { u: actor.userId, f: actor.familyId });
      await tx.execute(`UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP(3) WHERE tenant_id = :tenantId AND user_id = :u AND family_id <> :f AND revoked_at IS NULL`,
        { u: actor.userId, f: actor.familyId });
      await this.audit.log(tx, { actorUserId: actor.userId, action: 'auth.sessions_ended_others', entityType: 'user', entityId: actor.userId, metadata: { sessions: Number(n) } }, ctx);
      return { ended: Number(n) };
    });
  }
}

@ApiTags('auth')
@ApiBearerAuth()
@Controller({ path: 'auth/sessions', version: '1' })
export class SessionsController {
  constructor(private readonly svc: SessionsService) {}

  @Get()
  list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }

  @Post('end-others') @HttpCode(200)
  endOthers(@CurrentUser() u: AuthUser, @ReqContext() ctx: RequestContext) { return this.svc.endOthers(u, ctx); }

  @Delete(':id') @HttpCode(204)
  end(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) { return this.svc.end(u, id, ctx); }
}
