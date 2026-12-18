import { codeAt, fromBase32, stepOf } from '../src/auth/totp';
import { bearer, nextIp, ownerConnection, provision, RUN, startApp, TestApp, token } from './support/harness';

const A = `pw-a-${RUN}`;
const B = `pw-b-${RUN}`;
const PW = 'first-pass-1234';
const NEW = 'second-pass-5678';

describe('Changing and resetting passwords (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let adminB: string;
  let tenantId: string;
  const ids: Record<string, string> = {};

  const api = (tok: string) => ({
    get: (p: string) => t.http.get(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', nextIp()),
    post: (p: string, b: unknown = {}) => t.http.post(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', nextIp()).send(b as object),
  });
  const signIn = (email: string, password: string, tenant = A) => t.http.post('/api/v1/auth/login').set('X-Forwarded-For', nextIp()).send({ tenant, email, password, refreshTokenDelivery: 'body' });
  const reset = (b: Record<string, string>) => t.http.post('/api/v1/auth/password-reset').set('X-Forwarded-For', nextIp()).send({ tenant: A, newPassword: NEW, ...b });
  const code = (secret: string, ahead = 0) => codeAt(fromBase32(secret), stepOf(Date.now()) + ahead);
  const audit = async (action: string) => {
    const c = await ownerConnection();
    try { const [rows] = await c.query(`SELECT entity_id FROM audit_logs WHERE tenant_id = ? AND action = ?`, [tenantId, action]); return (rows as { entity_id: string }[]).map((r) => r.entity_id); } finally { await c.end(); }
  };

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin@${A}.test`, PW);
    await provision(t.platformDb, B, `admin@${B}.test`, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    adminB = await token(t.http, B, `admin@${B}.test`, PW);
    tenantId = (await api(admin).get('/auth/me').expect(200)).body.tenant.id;
    for (const n of ['ann', 'bob', 'cat']) ids[n] = (await api(admin).post('/users', { email: `${n}@${A}.test`, displayName: n, password: PW, roles: ['agent'] }).expect(201)).body.id;
  });

  afterAll(async () => t?.close());

  it('lets a signed-in person change their own password; other sessions end, this one goes on', async () => {
    const first = (await signIn(`ann@${A}.test`, PW).expect(200)).body;
    const here = await token(t.http, A, `ann@${A}.test`, PW);
    await api(here).post('/auth/password', { currentPassword: 'wrong-pass-0000', newPassword: NEW }).expect(401);
    await api(here).post('/auth/password', { currentPassword: PW, newPassword: 'short1' }).expect(400);
    await api(here).post('/auth/password', { currentPassword: PW, newPassword: 'onlyletterspassword' }).expect(400);
    await api(here).post('/auth/password', { currentPassword: PW, newPassword: PW }).expect(400);
    const r = (await api(here).post('/auth/password', { currentPassword: PW, newPassword: NEW }).expect(200)).body;
    expect(r.accessToken).toBeTruthy();
    expect(r.refreshToken).toBeUndefined(); // the web gets it as a cookie
    await api(r.accessToken).get('/auth/me').expect(200);
    // the other device's session cannot be renewed
    await t.http.post('/api/v1/auth/refresh').set('X-Forwarded-For', nextIp()).send({ refreshToken: first.refreshToken }).expect(401);
    await signIn(`ann@${A}.test`, PW).expect(401);
    await signIn(`ann@${A}.test`, NEW).expect(200);
    expect(await audit('auth.password_changed')).toEqual([ids.ann]);
    expect(await audit('auth.password_change_failed')).toEqual([ids.ann]);
  });

  it('counts wrong current passwords like wrong sign-ins and locks after five', async () => {
    const bob = await token(t.http, A, `bob@${A}.test`, PW);
    for (let i = 0; i < 4; i++) await api(bob).post('/auth/password', { currentPassword: 'wrong-pass-0000', newPassword: NEW }).expect(401);
    const fifth = await api(bob).post('/auth/password', { currentPassword: 'wrong-pass-0000', newPassword: NEW }).expect(401);
    expect(fifth.body.error.message).toMatch(/15 minutes/);
    await api(bob).post('/auth/password', { currentPassword: PW, newPassword: NEW }).expect(401); // locked, even with the right one
    await signIn(`bob@${A}.test`, PW).expect(401);
  });

  it('lets an administrator set a new password, which also lifts a lockout and ends the person\'s sessions', async () => {
    const agentTok = await token(t.http, A, `cat@${A}.test`, PW);
    await api(agentTok).post(`/users/${ids.ann}/password`, { password: NEW }).expect(403); // agents cannot
    await api(admin).post(`/users/${ids.bob}/password`, { password: 'short' }).expect(400);
    await api(adminB).post(`/users/${ids.bob}/password`, { password: NEW }).expect(404); // another company's admin
    const me = (await api(admin).get('/auth/me').expect(200)).body.user.id;
    await api(admin).post(`/users/${me}/password`, { password: NEW }).expect(400); // own password: on My profile
    await api(admin).post(`/users/${ids.bob}/password`, { password: NEW }).expect(204);
    await signIn(`bob@${A}.test`, NEW).expect(200); // the lockout from before is gone
    expect(await audit('user.password_set')).toEqual([ids.bob]);
  });

  it('resets a forgotten password with the authenticator code, for people who use two-step login', async () => {
    const cat = await token(t.http, A, `cat@${A}.test`, PW);
    // without two-step login there is nothing to prove it with: the same answer as for a wrong detail
    const noTwoStep = await reset({ email: `cat@${A}.test`, code: '123456' }).expect(401);
    const { secret } = (await api(cat).post('/auth/two-step/setup').expect(200)).body;
    const { recoveryCodes } = (await api(cat).post('/auth/two-step/confirm', { code: code(secret) }).expect(200)).body;
    const wrong = await reset({ email: `cat@${A}.test`, code: '000000' }).expect(401);
    const nobody = await reset({ email: `nobody@${A}.test`, code: '000000' }).expect(401);
    const noCompany = await reset({ tenant: `nope-${RUN}`, email: `cat@${A}.test`, code: '000000' }).expect(401);
    for (const r of [wrong, nobody, noCompany]) expect(r.body.error.message).toBe(noTwoStep.body.error.message);
    await reset({ email: `cat@${A}.test`, code: code(secret, 1), newPassword: 'short' }).expect(400);
    await reset({ email: `cat@${A}.test`, code: code(secret, 1) }).expect(204);
    await reset({ email: `cat@${A}.test`, code: code(secret, 1) }).expect(401); // a code works once
    await api(cat).get('/auth/me').expect(200); // an access token lives out its few minutes; its session cannot be renewed
    const first = (await signIn(`cat@${A}.test`, NEW).expect(200)).body;
    expect(first.twoStepRequired).toBe(true); // two-step login stays on
    // a recovery code works too, once
    await reset({ email: `CAT@${A}.test`, code: recoveryCodes[0], newPassword: 'third-pass-9012' }).expect(204);
    await reset({ email: `cat@${A}.test`, code: recoveryCodes[0], newPassword: 'third-pass-9013' }).expect(401);
    expect((await signIn(`cat@${A}.test`, 'third-pass-9012').expect(200)).body.twoStepRequired).toBe(true);
    expect(await audit('auth.password_reset_with_code')).toEqual([ids.cat, ids.cat]);
    expect((await audit('auth.password_reset_failed')).length).toBeGreaterThanOrEqual(2);
  });
});
