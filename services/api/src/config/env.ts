export interface DbConfig {
  host: string;
  port: number;
  name: string;
  tls: boolean;
  poolSize: number;
  apiUser: string;
  apiPassword: string;
  platformUser: string;
  platformPassword: string;
}

/** Comma separated STUN/TURN urls; entries with another scheme are ignored. */
function iceList(value: string, scheme: RegExp): string[] {
  return value.split(',').map((s) => s.trim()).filter((s) => scheme.test(s) && s.length <= 200).slice(0, 6);
}

export interface AppConfig {
  nodeEnv: string;
  port: number;
  logLevel: string;
  db: DbConfig;
  jwtAccessSecret: string;
  /** 32-byte AES-256-GCM key for SIP/ARI credentials at rest. */
  credentialsKey: Buffer;
  jwtAccessTtlSeconds: number;
  refreshTtlDays: number;
  corsOrigins: string[];
  /** Where the Windows installer is hosted (non-secret, https). Empty = the Download page says it is not published yet. */
  desktopDownloadUrl: string;
  desktopVersion: string;
  /** Transport given to call servers created from an Excel call list (the Excel has only the IP). */
  defaultSipTransport: 'wss' | 'ws' | 'udp' | 'tcp';
  /** Maximum time an outbound call may ring at the called party before the softphone cancels it. */
  ringTimeoutSeconds: number;
  /** ICE servers handed to browser softphones (Direct browser-to-PBX mode). Browsers only ever receive SHORT-LIVED TURN credentials derived from turnSecret (coturn use-auth-secret); the secret itself and any fixed TURN password never leave the server. */
  webrtc: { stunUrls: string[]; turnUrls: string[]; turnSecret?: string; turnTtlSeconds: number };
  natsUrl?: string;
  outboxRelayEnabled: boolean;
  /** Seconds a tenant status is cached by the auth guard (suspension propagation delay). */
  tenantStatusCacheSeconds: number;
  /** Webhooks and connection tests. allowPrivateTargets is for development and tests only: in production a saved address must be on the public internet. */
  integrations: { allowPrivateTargets: boolean; retryDelayMs: number };
  /** Live call transcription. The key is a secret from the host environment only; without it the feature cannot be used. */
  stt: { apiKey?: string; apiUrl: string };
  /** This site's public address, used in e-mailed links and as the sign-in return address. Empty = both features stay off. */
  publicUrl: string;
  /** Sign in with Google or Microsoft. A provider without its keys is not offered. */
  oauth: { google?: { clientId: string; clientSecret: string }; microsoft?: { clientId: string; clientSecret: string; tenant: string; companies: string[] }; stubUrl?: string };
  /** Lets an outside scheduler start the background jobs (e-mailed reports). Without it that address does not exist. */
  cronSecret?: string;
  /** Outgoing mail. Without both values nothing is sent. */
  mail: { smtpUrl?: string; from?: string };
}

const DEEPGRAM_HOST = /^https:\/\/api(\.(eu|in|au|us))?\.deepgram\.com$/;

/** Only Deepgram's own hosts in production, so a changed setting cannot send the key somewhere else. Tests point it at a local stand-in. */
function sttUrl(value: string | undefined, production: boolean): string {
  const url = (value || 'https://api.deepgram.com').replace(/\/+$/, '');
  if (DEEPGRAM_HOST.test(url) || (!production && /^http:\/\/127\.0\.0\.1:\d+$/.test(url))) return url;
  throw new Error('Invalid configuration: DEEPGRAM_API_URL must be one of the https://api[.eu|.in|.au|.us].deepgram.com hosts');
}

export const APP_CONFIG = Symbol('APP_CONFIG');

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const list = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

/** https only in production: e-mailed links and sign-in returns must not travel unprotected. */
function publicUrl(value: string | undefined, production: boolean): string {
  const url = (value ?? '').replace(/\/+$/, '');
  return /^https:\/\/[^\s/?#]+$/.test(url) || (!production && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url)) ? url : '';
}

function int(name: string, value: string | undefined, def: number, min: number, max: number): number {
  const n = value === undefined || value === '' ? def : Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be an integer in [${min}, ${max}]`);
  return n;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const errors: string[] = [];
  const req = (k: string) => {
    const v = env[k];
    if (!v) errors.push(`${k} is required`);
    return v ?? '';
  };
  const prefix = env.DB_USER_PREFIX ?? '';
  const jwtAccessSecret = env.JWT_ACCESS_SECRET ?? '';
  if (jwtAccessSecret.length < 32) errors.push('JWT_ACCESS_SECRET must be at least 32 characters');
  const credentialsKey = Buffer.from(env.CREDENTIALS_ENCRYPTION_KEY ?? '', 'base64');
  if (credentialsKey.length !== 32) errors.push('CREDENTIALS_ENCRYPTION_KEY must be 32 bytes, base64-encoded');
  const db: DbConfig = {
    host: req('DB_HOST'),
    port: int('DB_PORT', env.DB_PORT, 4000, 1, 65535),
    name: req('DB_NAME'),
    tls: env.DB_TLS === 'true',
    poolSize: int('DB_POOL_SIZE', env.DB_POOL_SIZE, 10, 1, 200),
    apiUser: env.DB_API_USER || `${prefix}dialer_api`,
    apiPassword: req('DB_API_PASSWORD'),
    platformUser: env.DB_PLATFORM_USER || `${prefix}dialer_platform`,
    platformPassword: req('DB_PLATFORM_PASSWORD'),
  };
  const turnUrls = iceList(env.WEBRTC_TURN_URLS ?? '', /^turns?:/i);
  if (turnUrls.length && !env.WEBRTC_TURN_SECRET) errors.push('WEBRTC_TURN_URLS needs WEBRTC_TURN_SECRET: browsers only get short-lived TURN credentials derived from it (a fixed TURN username/password is not supported)');
  if (errors.length) throw new Error(`Invalid configuration:\n - ${errors.join('\n - ')}`);
  return {
    nodeEnv: env.NODE_ENV ?? 'development',
    port: int('PORT', env.PORT, 3000, 1, 65535),
    logLevel: env.LOG_LEVEL ?? (env.NODE_ENV === 'test' ? 'silent' : 'info'),
    db,
    jwtAccessSecret,
    credentialsKey,
    jwtAccessTtlSeconds: int('JWT_ACCESS_TTL_SECONDS', env.JWT_ACCESS_TTL_SECONDS, 900, 60, 3600),
    refreshTtlDays: int('REFRESH_TTL_DAYS', env.REFRESH_TTL_DAYS, 30, 1, 90),
    corsOrigins: (env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    desktopDownloadUrl: /^(https:\/\/|\/(?!\/))\S+$/.test(env.DESKTOP_DOWNLOAD_URL ?? '') ? env.DESKTOP_DOWNLOAD_URL! : '',
    desktopVersion: (env.DESKTOP_VERSION ?? '').slice(0, 20),
    defaultSipTransport: (['wss', 'ws', 'udp', 'tcp'] as const).find((t) => t === env.DEFAULT_SIP_TRANSPORT) ?? 'wss',
    ringTimeoutSeconds: int('RING_TIMEOUT_SECONDS', env.RING_TIMEOUT_SECONDS, 5, 1, 120),
    webrtc: {
      stunUrls: iceList(env.WEBRTC_STUN_URLS ?? 'stun:stun.l.google.com:19302', /^stuns?:/i),
      turnUrls,
      turnSecret: env.WEBRTC_TURN_SECRET || undefined,
      turnTtlSeconds: int('WEBRTC_TURN_TTL_SECONDS', env.WEBRTC_TURN_TTL_SECONDS, 86400, 300, 604800),
    },
    natsUrl: env.NATS_URL || undefined,
    outboxRelayEnabled: env.OUTBOX_RELAY_ENABLED === 'true',
    tenantStatusCacheSeconds: int('TENANT_STATUS_CACHE_SECONDS', env.TENANT_STATUS_CACHE_SECONDS, 15, 0, 300),
    stt: { apiKey: env.DEEPGRAM_API_KEY || undefined, apiUrl: sttUrl(env.DEEPGRAM_API_URL, env.NODE_ENV === 'production') },
    publicUrl: publicUrl(env.APP_PUBLIC_URL, env.NODE_ENV === 'production'),
    oauth: {
      google: env.OAUTH_GOOGLE_CLIENT_ID && env.OAUTH_GOOGLE_CLIENT_SECRET ? { clientId: env.OAUTH_GOOGLE_CLIENT_ID, clientSecret: env.OAUTH_GOOGLE_CLIENT_SECRET } : undefined,
      // one company directory only (its ID), never "common": there the e-mail claim can be set by any stranger's directory
      // and only for the companies named: that directory's administrator decides what e-mail its people have
      microsoft: env.OAUTH_MICROSOFT_CLIENT_ID && env.OAUTH_MICROSOFT_CLIENT_SECRET && GUID.test(env.OAUTH_MICROSOFT_TENANT_ID ?? '') && list(env.OAUTH_MICROSOFT_COMPANIES).length
        ? { clientId: env.OAUTH_MICROSOFT_CLIENT_ID, clientSecret: env.OAUTH_MICROSOFT_CLIENT_SECRET, tenant: env.OAUTH_MICROSOFT_TENANT_ID!.toLowerCase(), companies: list(env.OAUTH_MICROSOFT_COMPANIES) } : undefined,
      stubUrl: env.NODE_ENV !== 'production' && /^http:\/\/127\.0\.0\.1:\d+$/.test(env.OAUTH_STUB_URL ?? '') ? env.OAUTH_STUB_URL : undefined,
    },
    cronSecret: (env.CRON_SECRET?.length ?? 0) >= 16 ? env.CRON_SECRET : undefined,
    mail: { smtpUrl: env.SMTP_URL || undefined, from: env.MAIL_FROM || undefined },
    integrations: { allowPrivateTargets: env.WEBHOOK_ALLOW_PRIVATE === 'true' && env.NODE_ENV !== 'production', retryDelayMs: int('WEBHOOK_RETRY_DELAY_MS', env.WEBHOOK_RETRY_DELAY_MS, 1000, 0, 60000) },
  };
}
