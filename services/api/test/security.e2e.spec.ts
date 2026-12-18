import { codeAt, fromBase32, stepOf } from '../src/auth/totp';
import { bearer, nextIp, ownerConnection, provision, RUN, startApp, TestApp, token } from './support/harness';

const A = `se-a-${RUN}`;
const B = `se-b-${RUN}`;
const PW = 'secure-pass-1234';

describe('Two-step login and security settings (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let adminB: string;
  let tenantId: string;
  const ids: Record<string, string> = {};

  const api = (tok: string) => ({
    get: (p: string) => t.http.get(`/api/v1${p}`).set(bearer(tok)),
    post: (p: string, b: unknown = {}) => t.http.post(`/api/v1${p}`).set(bearer(tok)).send(b as object),
    put: (p: string, b: unknown) => t.http.put(`/api/v1${p}`).set(bearer(tok)).send(b as object),
    delete: (p: string) => t.http.delete(`/api/v1${p}`).set(bearer(tok)),
  });
  /** The code the app shows for this secret, this step or a step on. */
  const code = (secret: string, ahead = 0) => codeAt(fromBase32(secret), stepOf(Date.now()) + ahead);
  const signIn = (email: string, password = PW, tenant = A) => t.http.post('/api/v1/auth/login').set('X-Forwarded-For', nextIp()).send({ tenant, email, password, refreshTokenDelivery: 'body' });
  const second = (challenge: string, c: string) => t.http.post('/api/v1/auth/login/two-step').set('X-Forwarded-For', nextIp()).send({ challenge, code: c, refreshTokenDelivery: 'body' });

  /** Switches two-step on for a signed-in person; returns the secret and the recovery codes. */
  async function enrol(tok: string) {
    const { secret } = (await api(tok).post('/auth/two-step/setup').expect(200)).body;
    const { recoveryCodes } = (await api(tok).post('/auth/two-step/confirm', { code: code(secret) }).expect(200)).body;
    return { secret: secret as string, recoveryCodes: recoveryCodes as string[] };
  }

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin@${A}.test`, PW);
    await provision(t.platformDb, B, `admin@${B}.test`, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    adminB = await token(t.http, B, `admin@${B}.test`, PW);
    tenantId = (await api(admin).get('/auth/me').expect(200)).body.tenant.id;
    for (const n of ['ann', 'bob', 'cat', 'dev']) ids[n] = (await api(admin).post('/users', { email: `${n}@${A}.test`, displayName: n, password: PW, roles: ['agent'] }).expect(201)).body.id;
  });

  afterAll(async () => t?.close());

  it('starts with two-step login off for everyone, and signs in with the password alone', async () => {
    const me = (await api(admin).get('/auth/me').expect(200)).body;
    expect(me).toMatchObject({ twoStep: { enabled: false, required: false, setupRequired: false }, maskNumbers: false });
    expect((await signIn(`ann@${A}.test`).expect(200)).body.accessToken).toBeTruthy();
  });

  it('is set up in two steps: a secret for the app, then the first code from it', async () => {
    const ann = await token(t.http, A, `ann@${A}.test`, PW);
    await api(ann).post('/auth/two-step/confirm', { code: '123456' }).expect(400); // nothing to confirm yet
    const s = (await api(ann).post('/auth/two-step/setup').expect(200)).body;
    expect(s.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(s.uri).toContain(`secret=${s.secret}`);
    expect(s.uri).toContain(encodeURIComponent(`ann@${A}.test`));
    expect((await api(ann).get('/auth/two-step').expect(200)).body).toMatchObject({ enabled: false }); // not on until a code is typed
    expect((await signIn(`ann@${A}.test`).expect(200)).body.accessToken).toBeTruthy(); // so the password still works
    await api(ann).post('/auth/two-step/confirm', { code: '000000' }).expect(400);
    await api(ann).post('/auth/two-step/confirm', { code: 'abc' }).expect(400);
    const done = (await api(ann).post('/auth/two-step/confirm', { code: code(s.secret) }).expect(200)).body;
    expect(done.recoveryCodes).toHaveLength(8);
    expect(new Set(done.recoveryCodes).size).toBe(8);
    expect((await api(ann).get('/auth/two-step').expect(200)).body).toEqual({ enabled: true, recoveryCodesLeft: 8, required: false });
    await api(ann).post('/auth/two-step/setup').expect(409); // already on
    await api(ann).post('/auth/two-step/confirm', { code: code(s.secret) }).expect(409);
    // the secret is stored encrypted, never as it was shown
    const c = await ownerConnection();
    try {
      const [rows] = await c.query(`SELECT secret_enc, recovery_hashes FROM user_two_step WHERE user_id = ?`, [ids.ann]);
      const row = (rows as { secret_enc: string; recovery_hashes: string }[])[0];
      expect(row.secret_enc.startsWith('v1.')).toBe(true);
      expect(row.secret_enc).not.toContain(s.secret);
      for (const r of done.recoveryCodes) expect(row.recovery_hashes).not.toContain(r);
    } finally { await c.end(); }
    saved.ann = { secret: s.secret, recoveryCodes: done.recoveryCodes };
  });
  const saved: Record<string, { secret: string; recoveryCodes: string[] }> = {};

  it('asks for the code after the password, and gives no session until it is right', async () => {
    const first = (await signIn(`ann@${A}.test`).expect(200)).body;
    expect(first).toEqual({ twoStepRequired: true, challenge: expect.any(String) });
    expect(first.accessToken).toBeUndefined();
    // the challenge is no access token
    await t.http.get('/api/v1/auth/me').set(bearer(first.challenge)).expect(401);
    await signIn(`ann@${A}.test`, 'wrong-password-1').expect(401); // a wrong password never reaches the second step
    // a wrong code, a made-up challenge and one altered after it was signed
    await second(first.challenge, '000000').expect(401);
    await second('x'.repeat(40), code(saved.ann.secret, 1)).expect(401);
    const [body, mac] = first.challenge.split('.');
    await second(`${body}.${mac.slice(0, -2)}AA`, code(saved.ann.secret, 1)).expect(401);
    // the right code (a step after the one used to set up) gives the session
    const ok = (await second(first.challenge, code(saved.ann.secret, 1)).expect(200)).body;
    expect(ok.accessToken).toBeTruthy();
    expect((await api(ok.accessToken).get('/auth/me').expect(200)).body.twoStep).toMatchObject({ enabled: true });
    // the same code is refused if used again
    await second(first.challenge, code(saved.ann.secret, 1)).expect(401);
  });

  it('accepts each recovery code once, and tells how many are left', async () => {
    const [r1, r2] = saved.ann.recoveryCodes;
    const ch = async () => (await signIn(`ann@${A}.test`).expect(200)).body.challenge as string;
    const tokens = (await second(await ch(), r1.toUpperCase()).expect(200)).body; // capitals and spaces do not matter
    expect(tokens.accessToken).toBeTruthy();
    await second(await ch(), r1).expect(401); // used
    const t2 = (await second(await ch(), ` ${r2} `).expect(200)).body.accessToken;
    expect((await api(t2).get('/auth/two-step').expect(200)).body.recoveryCodesLeft).toBe(6);
    saved.ann.recoveryCodes = saved.ann.recoveryCodes.slice(2);
  });

  it('locks the account after repeated wrong codes, as it does for wrong passwords', async () => {
    const bob = await token(t.http, A, `bob@${A}.test`, PW);
    const b = await enrol(bob);
    const ch = (await signIn(`bob@${A}.test`).expect(200)).body.challenge as string;
    for (let i = 0; i < 5; i++) await second(ch, '000000').expect(401);
    // locked: even the right code does not get in
    await second(ch, b.recoveryCodes[0]).expect(401);
    await signIn(`bob@${A}.test`).expect(401);
    const c = await ownerConnection();
    try { await c.query(`UPDATE users SET locked_until = NULL, failed_login_count = 0 WHERE id = ?`, [ids.bob]); } finally { await c.end(); }
    saved.bob = b;
    expect((await second((await signIn(`bob@${A}.test`).expect(200)).body.challenge, b.recoveryCodes[0]).expect(200)).body.accessToken).toBeTruthy();
  });

  it('is switched off only with the password and a code, and by an administrator when a phone is lost', async () => {
    const cat = await token(t.http, A, `cat@${A}.test`, PW);
    const k = await enrol(cat);
    await api(cat).post('/auth/two-step/disable', { password: 'not-my-password', code: k.recoveryCodes[0] }).expect(401);
    await api(cat).post('/auth/two-step/disable', { password: PW, code: '000000' }).expect(401);
    await api(cat).post('/auth/two-step/disable', { password: PW, code: k.recoveryCodes[0] }).expect(204);
    expect((await api(cat).get('/auth/two-step').expect(200)).body.enabled).toBe(false);
    expect((await signIn(`cat@${A}.test`).expect(200)).body.accessToken).toBeTruthy(); // the password alone again
    await api(cat).post('/auth/two-step/disable', { password: PW, code: '123456' }).expect(400); // not on

    // a lost phone: an administrator removes it; nobody else may, and not across companies
    await api(admin).delete(`/users/${ids.ann}/two-step`).expect(204);
    await api(admin).delete(`/users/${ids.ann}/two-step`).expect(400);
    await api(cat).delete(`/users/${ids.bob}/two-step`).expect(403);
    await api(adminB).delete(`/users/${ids.bob}/two-step`).expect(404);
    expect((await signIn(`ann@${A}.test`).expect(200)).body.accessToken).toBeTruthy();
  });

  it('can be required for a company: a person who has not set it up can do nothing else until they do', async () => {
    await api(admin).get('/security/settings').expect(200);
    const dev = await token(t.http, A, `dev@${A}.test`, PW);
    await api(dev).get('/security/settings').expect(403);
    await api(dev).put('/security/settings', { requireTwoStep: true, maskNumbers: false, autoScoreCalls: false }).expect(403);
    await api(admin).put('/security/settings', { requireTwoStep: 'yes', maskNumbers: false, autoScoreCalls: false }).expect(400);
    expect((await api(admin).put('/security/settings', { requireTwoStep: true, maskNumbers: false, autoScoreCalls: false }).expect(200)).body).toMatchObject({ requireTwoStep: true, maskNumbers: false, autoScoreCalls: false });

    const login = (await signIn(`dev@${A}.test`).expect(200)).body;
    const limited = login.accessToken as string;
    const me = (await api(limited).get('/auth/me').expect(200)).body;
    expect(me.twoStep).toMatchObject({ enabled: false, required: true, setupRequired: true });
    await api(limited).get('/agent/state').expect(403); // nothing but the setup is open
    await api(limited).get('/leads').expect(403);
    const k = await enrol(limited);
    // the session issued before the setup is still limited; a fresh one (refresh) is not
    await api(limited).get('/agent/state').expect(403);
    const fresh = (await t.http.post('/api/v1/auth/refresh').set('X-Forwarded-For', nextIp()).send({ refreshToken: login.refreshToken, refreshTokenDelivery: 'body' }).expect(200)).body.accessToken;
    expect((await api(fresh).get('/auth/me').expect(200)).body.twoStep).toMatchObject({ enabled: true, setupRequired: false });
    await api(fresh).get('/agent/state').expect(200);
    // and from now on they sign in with the code
    expect((await signIn(`dev@${A}.test`).expect(200)).body.twoStepRequired).toBe(true);
    saved.dev = k;

    // turning the requirement off frees a person who never set it up
    await api(admin).put('/security/settings', { requireTwoStep: false, maskNumbers: false, autoScoreCalls: false }).expect(200);
    expect((await signIn(`cat@${A}.test`).expect(200)).body.accessToken).toBeTruthy();
    const catLogin = (await signIn(`cat@${A}.test`).expect(200)).body.accessToken;
    await api(catLogin).get('/agent/state').expect(200);
  });

  it('keeps companies apart and writes every step to the audit log', async () => {
    expect((await api(adminB).get('/security/settings').expect(200)).body).toMatchObject({ requireTwoStep: false, maskNumbers: false, autoScoreCalls: false });
    const c = await ownerConnection();
    try {
      const [rows] = await c.query(`SELECT DISTINCT action FROM audit_logs WHERE tenant_id = ? AND action LIKE 'auth.two_step%' OR (tenant_id = ? AND action IN ('auth.recovery_codes_renewed', 'security.settings_saved', 'auth.password_ok_two_step_needed')) ORDER BY action`, [tenantId, tenantId]);
      expect((rows as { action: string }[]).map((r) => r.action)).toEqual(expect.arrayContaining([
        'auth.password_ok_two_step_needed', 'auth.two_step_disabled', 'auth.two_step_disable_refused', 'auth.two_step_enabled', 'auth.two_step_failed', 'auth.two_step_reset', 'auth.two_step_setup_started', 'security.settings_saved']));
    } finally { await c.end(); }
  });

  it('makes a fresh set of recovery codes only for someone with the app', async () => {
    const dev = (await second((await signIn(`dev@${A}.test`).expect(200)).body.challenge, saved.dev.recoveryCodes[0]).expect(200)).body.accessToken as string;
    await api(dev).post('/auth/two-step/recovery-codes', { code: '000000' }).expect(400);
    await api(dev).post('/auth/two-step/recovery-codes', { code: saved.dev.recoveryCodes[1] }).expect(400); // a recovery code is not enough for this
    const fresh = (await api(dev).post('/auth/two-step/recovery-codes', { code: code(saved.dev.secret, 1) }).expect(200)).body.recoveryCodes as string[];
    expect(fresh).toHaveLength(8);
    expect((await api(dev).get('/auth/two-step').expect(200)).body.recoveryCodesLeft).toBe(8);
    await second((await signIn(`dev@${A}.test`).expect(200)).body.challenge, saved.dev.recoveryCodes[2]).expect(401); // the old ones stopped working
    expect((await second((await signIn(`dev@${A}.test`).expect(200)).body.challenge, fresh[0]).expect(200)).body.accessToken).toBeTruthy();
  });
});
