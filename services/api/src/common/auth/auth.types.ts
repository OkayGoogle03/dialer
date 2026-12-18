/** Claims embedded in the access JWT. tid is the ONLY source of tenant context for authenticated requests. */
export interface AccessClaims {
  sub: string; // user id
  tid: string; // tenant id
  roles: string[];
  perms: string[];
  pa?: boolean; // platform admin
  s2?: boolean; // the company requires two-step login and this person has not set it up: only the setup is open
  pw?: boolean; // the password is older than the company allows: only changing it is open
  fam?: string; // the session (refresh token family) this token belongs to
}

export interface AuthUser {
  userId: string;
  tenantId: string;
  roles: string[];
  permissions: Set<string>;
  isPlatformAdmin: boolean;
  twoStepSetupRequired?: boolean;
  passwordChangeRequired?: boolean;
  /** the session this request comes from (absent in tokens issued before sessions were listed) */
  familyId?: string;
}

export interface RequestContext {
  ip?: string;
  userAgent?: string;
  correlationId?: string;
}
