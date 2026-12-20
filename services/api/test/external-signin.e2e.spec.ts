import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { emailFromClaims } from '../src/auth/external';
import { nextIp, provision, RUN, startApp, TestApp, token } from './support/harness';
import { post } from './support/fixtures';

const A = `ex-a-${RUN}`;
const B = `ex-b-${RUN}`;
const PW = 'external-pass-12';
const PUBLIC = 'http://localhost:5174';
const DIRECTORY = '11111111-2222-3333-4444-555555555555';
const person = (n: string) => `${n}-${RUN}@gmail.com`;

describe('Sign in with Google or Microsoft, and password links by e-mail (TiDB)', () => {
  let t: TestApp;
  let provider: http.Server;
  let smtp: net.Server;
  let admin: string;
  let claims: Record<string, unknown> = {};
  let lastForm = new URLSearchParams();
  const mails: string[] = [];

  beforeAll(async () => {
    // stands in for the provider's token address
    provider = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        lastForm = new URLSearchParams(body);
        const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id_token: `x.${payload}.x` }));
      });
    });
    // just enough SMTP to receive one message
    smtp = net.createServer((s) => {
      let data = false;
      let message = '';
      s.write('220 test\r\n');
      s.on('data', (chunk) => {
        const text = chunk.toString();
        if (data) {
          message += text;
          if (message.endsWith('\r\n.\r\n')) { mails.push(message); message = ''; data = false; s.write('250 ok\r\n'); }
          return;
        }
        for (const line of text.split('\r\n').filter(Boolean)) {
          if (/^DATA/i.test(line)) { data = true; s.write('354 go\r\n'); }
          else if (/^QUIT/i.test(line)) s.end('221 bye\r\n');
          else s.write('250 ok\r\n');
        }
      });
    });
    await Promise.all([new Promise<void>((r) => provider.listen(0, '127.0.0.1', r)), new Promise<void>((r) => smtp.listen(0, '127.0.0.1', r))]);
    Object.assign(process.env, {
      APP_PUBLIC_URL: PUBLIC,
      OAUTH_GOOGLE_CLIENT_ID: 'google-client', OAUTH_GOOGLE_CLIENT_SECRET: 'google-secret',
      OAUTH_MICROSOFT_CLIENT_ID: 'ms-client', OAUTH_MICROSOFT_CLIENT_SECRET: 'ms-secret', OAUTH_MICROSOFT_TENANT_ID: DIRECTORY, OAUTH_MICROSOFT_COMPANIES: A,
      OAUTH_STUB_URL: `http://127.0.0.1:${(provider.address() as AddressInfo).port}`,
      SMTP_URL: `smtp://127.0.0.1:${(smtp.address() as AddressInfo).port}`, MAIL_FROM: 'dialer@example.test',
    });
    t = await startApp();
    await provision(t.platformDb, A, person('admin'), PW);
    await provision(t.platformDb, B, person('other'), PW);
    admin = await token(t.http, A, person('admin'), PW);
    await post(t.http, admin, '/users', { email: person('ag'), displayName: 'Ag', password: 'longenough123', roles: ['agent'] });
  }, 120_000);

  afterAll(async () => {
    for (const k of Object.keys(process.env)) if (/^(OAUTH_|SMTP_URL|MAIL_FROM|APP_PUBLIC_URL)/.test(k)) delete process.env[k];
    await t?.close();
    provider?.close();
    smtp?.close();
  });

  const start = async (name: string, tenant: string) => {
    const r = await t.http.get(`/api/v1/auth/sso/${name}/start?tenant=${tenant}`).set('X-Forwarded-For', nextIp()).expect(302);
    return { to: new URL(r.headers.location), cookie: String(r.headers['set-cookie']).split(';')[0] };
  };
  const finish = (name: string, state: string, cookie: string) =>
    t.http.get(`/api/v1/auth/sso/${name}/callback?code=one-time&state=${state}`).set('Cookie', cookie).set('X-Forwarded-For', nextIp()).expect(302);
  const google = async (tenant: string, over: Record<string, unknown> = {}) => {
    const s = await start('google', tenant);
    claims = { iss: 'https://accounts.google.com', aud: 'google-client', exp: Math.floor(Date.now() / 1000) + 300, nonce: s.to.searchParams.get('nonce'), email: person('ag'), email_verified: true, ...over };
    return finish('google', s.to.searchParams.get('state')!, s.cookie);
  };

  it('says which ways in are set up', async () => {
    expect((await t.http.get('/api/v1/auth/options').expect(200)).body).toEqual({ google: true, microsoft: true, emailLink: true });
  });

  it('signs an existing user in with Google, with state, nonce and PKCE', async () => {
    const r = await google(A);
    expect(r.headers.location).toBe(`${PUBLIC}/`);
    expect(String(r.headers['set-cookie'])).toContain('dialer_rt=');
    expect(lastForm.get('code_verifier')).toBeTruthy();
    expect(lastForm.get('redirect_uri')).toBe(`${PUBLIC}/api/v1/auth/sso/google/callback`);
  });

  it('refuses a stranger, another company, a wrong nonce and a made-up state', async () => {
    for (const r of [await google(A, { email: person('nobody') }), await google(B), await google(A, { nonce: 'not-it' }), await google(A, { email_verified: false })]) {
      expect(r.headers.location).toBe(`${PUBLIC}/login#sso=failed`);
      expect(String(r.headers['set-cookie'])).not.toContain('dialer_rt=');
    }
    const s = await start('google', A);
    expect((await finish('google', 'made-up', s.cookie)).headers.location).toBe(`${PUBLIC}/login#sso=expired`);
    expect((await finish('google', s.to.searchParams.get('state')!, 'dialer_sso=x.y')).headers.location).toBe(`${PUBLIC}/login#sso=expired`);
  });

  it('lets Microsoft sign in only the companies named for it', async () => {
    for (const [tenant, email, ok] of [[A, person('ag'), true], [B, person('other'), false]] as const) {
      const s = await start('microsoft', tenant);
      claims = { iss: `https://login.microsoftonline.com/${DIRECTORY}/v2.0`, tid: DIRECTORY, aud: 'ms-client', exp: Math.floor(Date.now() / 1000) + 300, nonce: s.to.searchParams.get('nonce'), email };
      const r = await finish('microsoft', s.to.searchParams.get('state')!, s.cookie);
      expect(r.headers.location).toBe(ok ? `${PUBLIC}/` : `${PUBLIC}/login#sso=failed`);
    }
  });

  it('trusts an address only when the provider answers for it', () => {
    const base = { iss: 'https://accounts.google.com', aud: 'c', nonce: 'n', exp: 2_000_000_000, email_verified: true };
    const want = { clientId: 'c', nonce: 'n' };
    expect(emailFromClaims('google', { ...base, email: 'a@firm.test' }, want)).toBeNull();
    expect(emailFromClaims('google', { ...base, email: 'a@firm.test', hd: 'firm.test' }, want)).toBe('a@firm.test');
    expect(emailFromClaims('google', { ...base, email: 'a@gmail.com', exp: 1 }, want)).toBeNull();
    expect(emailFromClaims('google', { ...base, email: 'a@gmail.com', aud: 'else' }, want)).toBeNull();
  });

  it('e-mails a link that sets a new password once', async () => {
    const ask = (tenant: string, email: string) => t.http.post('/api/v1/auth/password-link').set('X-Forwarded-For', nextIp()).send({ tenant, email }).expect(204);
    await ask(A, person('nobody'));
    expect(mails).toHaveLength(0);
    await ask(A, person('ag'));
    expect(mails).toHaveLength(1);
    // the message is quoted-printable: undo SMTP dot-stuffing, join the soft line breaks and decode =3D
    const body = mails[0].replace(/\r\n\.\./g, '\r\n.').replace(/=\r\n/g, '').replace(/=3D/g, '=');
    const secret = body.match(/\/reset-password\?tenant=[a-z0-9-]+#([0-9a-f-]{36}\.[A-Za-z0-9_-]{43})/)![1];
    const use = (tok: string, newPassword: string, tenant = A) => t.http.post('/api/v1/auth/password-link/use').set('X-Forwarded-For', nextIp()).send({ tenant, token: tok, newPassword });
    await use(secret, 'brand-new-pass-77', B).expect(401);
    await use(`${secret.slice(0, -2)}xx`, 'brand-new-pass-77').expect(401);
    await use(secret, 'brand-new-pass-77').expect(204);
    await use(secret, 'another-pass-88').expect(401);
    await token(t.http, A, person('ag'), 'brand-new-pass-77');
  });

  it('sends at most three links an hour to one person', async () => {
    const before = mails.length;
    for (let i = 0; i < 4; i++) await t.http.post('/api/v1/auth/password-link').set('X-Forwarded-For', nextIp()).send({ tenant: A, email: person('admin') }).expect(204);
    expect(mails.length - before).toBe(3);
  });
});
