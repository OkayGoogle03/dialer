/** Claims embedded in the access JWT. tid is the ONLY source of tenant context for authenticated requests. */
export interface AccessClaims {
  sub: string; // user id
  tid: string; // tenant id
  roles: string[];
  perms: string[];
  pa?: boolean; // platform admin
  s2?: boolean; // the company requires two-step login and this person has not set it up: only the setup is open
}

export interface AuthUser {
  userId: string;
  tenantId: string;
  roles: string[];
  permissions: Set<string>;
  isPlatformAdmin: boolean;
  twoStepSetupRequired?: boolean;
}

export interface RequestContext {
  ip?: string;
  userAgent?: string;
  correlationId?: string;
}
