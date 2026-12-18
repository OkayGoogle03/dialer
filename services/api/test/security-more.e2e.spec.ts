import { codeAt, fromBase32, stepOf } from '../src/auth/totp';
import { bearer, login, nextIp, ownerConnection, provision, RUN, startApp, TestApp, token } from './support/harness';

const A = `sm-a-${RUN}`;
const B = `sm-b-${RUN}`;
const PW = 'secure-pass-1234';
const OFFICE = '198.51.100.7';
const HOME = '203.0.113.9';

describe('Devices, inactivity, sign-in addresses and the password rule (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let adminB: string;
  let tenantId: string;
  const ids: Record<string, string> = {};

  const api = (tok: string, ip = nextIp()) => ({
    get: (p: string) => t.http.get(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', ip),
    post: (p: string, b: unknown = {}) => t.http.post(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', ip).send(b as object),
    put: (p: string, b: unknown) => t.http.put(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', ip).send(b as object),
    delete: (p: string) => t.http.delete(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', ip),
  });
  const renew = (refreshToken: string, ip = nextIp()) => t.http.post('/api/v1/auth/refresh').set('X-Forwarded-For', ip).send({ refreshToken });
  const settings = (b: Record<string, unknown>, ip = nextIp()) => api(admin, ip).put('/security/settings', { requireTwoStep: false, maskNumbers: false, autoScoreCalls: false, ...b });
  const owner = async <T>(sql: string, p: unknown[]): Promise<T> => { const c = await ownerConnection(); try { return (await c.query(sql, p))[0] as T; } finally { await c.end(); } };
  const audit = async (action: string) => (await owner<{ entity_id: string }[]>(`SELECT entity_id FROM audit_logs WHERE tenant_id = ? AND action = ?`, [tenantId, action])).map((r) => r.entity_id);

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin@${A}.test`, PW);
    await provision(t.platformDb, B, `admin@${B}.test`, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    adminB = await token(t.http, B, `admin@${B}.test`, PW);
    tenantId = (await api(admin).get('/auth/me').expect(200)).body.tenant.id;
    for (const n of ['ann', 'bob', 'cat', 'dan']) ids[n] = (await api(admin).post('/users', { email: `${n}@${A}.test`, displayName: n, password: PW, roles: ['agent'] }).expect(201)).body.id;
  });

  afterAll(async () => t?.close());

  it('starts with every new choice off', async () => {
    const s = (await api(admin, OFFICE).get('/security/settings').expect(200)).body;
    expect(s).toMatchObject({ idleMinutes: 0, ipAllowlist: '', passwordMinLength: 12, passwordMaxAgeDays: 0, yourAddress: OFFICE });
    expect((await api(admin).get('/auth/me').expect(200)).body).toMatchObject({ idleMinutes: 0, password: { minLength: 12, maxAgeDays: 0, changeRequired: false } });
    for (const bad of [{ idleMinutes: 7 }, { passwordMinLength: 11 }, { passwordMinLength: 65 }, { passwordMaxAgeDays: 45 }]) await settings(bad).expect(400);
    await api(`${admin}`).put('/security/settings', { requireTwoStep: false, maskNumbers: false, autoScoreCalls: false, yourAddress: 'x' }).expect(400);
  });

  it('lists a person\'s signed-in devices and signs one, or all the others, out', async () => {
    const phone = (await login(t.http, A, `ann@${A}.test`, PW).then((r) => r.body)) as { accessToken: string; refreshToken: string };
    const laptop = (await t.http.post('/api/v1/auth/login').set('X-Forwarded-For', OFFICE).set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36')
      .send({ tenant: A, email: `ann@${A}.test`, password: PW, refreshTokenDelivery: 'body' }).expect(200)).body;
    const tablet = (await login(t.http, A, `ann@${A}.test`, PW)).body;
    const list = (await api(laptop.accessToken).get('/auth/sessions').expect(200)).body;
    expect(list).toHaveLength(3);
    expect(list[0]).toMatchObject({ current: true, device: 'Chrome on Windows', ip: OFFICE });
    expect(list.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
    // renewing keeps it one device
    const renewed = (await renew(phone.refreshToken).expect(200)).body;
    expect((await api(laptop.accessToken).get('/auth/sessions').expect(200)).body).toHaveLength(3);
    // another person cannot see or end ann's devices
    const bob = await token(t.http, A, `bob@${A}.test`, PW);
    expect((await api(bob).get('/auth/sessions').expect(200)).body.map((s: { id: string }) => s.id)).not.toContain(list[1].id);
    await api(bob).delete(`/auth/sessions/${list[1].id}`).expect(404);
    // end one
    const phoneId = list.find((s: { current: boolean; id: string }) => !s.current).id;
    await api(laptop.accessToken).delete(`/auth/sessions/${phoneId}`).expect(204);
    await api(laptop.accessToken).delete(`/auth/sessions/${phoneId}`).expect(404);
    expect((await api(laptop.accessToken).get('/auth/sessions').expect(200)).body).toHaveLength(2);
    // end the others: the laptop stays
    expect((await api(laptop.accessToken).post('/auth/sessions/end-others').expect(200)).body).toEqual({ ended: 1 });
    await renew(tablet.refreshToken).expect(401);
    await renew(laptop.refreshToken).expect(200);
    expect(renewed.refreshToken === phone.refreshToken).toBe(false);
    expect(await audit('auth.session_ended')).toEqual([ids.ann]);
    expect(await audit('auth.sessions_ended_others')).toEqual([ids.ann]);
  });

  it('lets an administrator sign a person out everywhere', async () => {
    const cat = (await login(t.http, A, `cat@${A}.test`, PW)).body;
    await api(cat.accessToken).post(`/users/${ids.dan}/sign-out`).expect(403); // agents cannot
    await api(adminB).post(`/users/${ids.cat}/sign-out`).expect(404); // another company
    expect((await api(admin).post(`/users/${ids.cat}/sign-out`).expect(200)).body).toEqual({ ended: 1 });
    await renew(cat.refreshToken).expect(401);
    await login(t.http, A, `cat@${A}.test`, PW).then((r) => expect(r.status).toBe(200)); // the password still works
    expect(await audit('user.signed_out_everywhere')).toEqual([ids.cat]);
  });

  it('ends a session that was not renewed for longer than the inactivity limit', async () => {
    await settings({ idleMinutes: 15 }).expect(200);
    expect((await api(admin).get('/auth/me').expect(200)).body.idleMinutes).toBe(15);
    const fresh = (await login(t.http, A, `dan@${A}.test`, PW)).body;
    const stale = (await login(t.http, A, `dan@${A}.test`, PW)).body;
    const fresher = (await renew(fresh.refreshToken).expect(200)).body; // in use: renewed
    // the browser holding "stale" was closed 40 minutes ago (more than the 15 minutes limit + 15 minutes for its last access token)
    const tokenId = String(stale.refreshToken).split('.')[1];
    const moved = await owner<{ affectedRows: number }>(`UPDATE refresh_tokens SET created_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 40 MINUTE) WHERE id = ?`, [tokenId]);
    expect(moved.affectedRows).toBe(1);
    await renew(stale.refreshToken).expect(401);
    await renew(fresher.refreshToken).expect(200);
    expect(await audit('auth.session_idle_ended')).toEqual([ids.dan]);
    await settings({ idleMinutes: 0 }).expect(200);
  });

  it('allows sign-in only from the company\'s addresses when it has a list', async () => {
    const bad = await settings({ ipAllowlist: '198.51.100.0/24\nnot-an-address\n10.0.0.0/99' }, OFFICE).expect(400);
    expect(bad.body.error.message).toMatch(/not-an-address/);
    const self = await settings({ ipAllowlist: '192.0.2.0/24' }, OFFICE).expect(400); // would lock the administrator out
    expect(self.body.error.message).toContain(OFFICE);
    const ok = (await settings({ ipAllowlist: '198.51.100.0/24, 2001:db8::/32 198.51.100.0/24' }, OFFICE).expect(200)).body;
    expect(ok.ipAllowlist).toBe('198.51.100.0/24\n2001:db8::/32');
    // the other choices are kept when the list is left out of a save
    expect((await settings({ idleMinutes: 30 }, OFFICE).expect(200)).body.ipAllowlist).toBe('198.51.100.0/24\n2001:db8::/32');

    await login(t.http, A, `bob@${A}.test`, PW, OFFICE).then((r) => expect(r.status).toBe(200));
    await login(t.http, A, `bob@${A}.test`, PW, '2001:db8::5').then((r) => expect(r.status).toBe(200));
    const home = await login(t.http, A, `bob@${A}.test`, PW, HOME);
    expect(home.status).toBe(403);
    expect(home.body.error.message).toMatch(/only from its own network/);
    // the same answer whatever the password, and it does not count as a wrong password
    expect((await login(t.http, A, `bob@${A}.test`, 'wrong-pass-0000', HOME)).status).toBe(403);
    expect((await owner<{ failed_login_count: number }[]>(`SELECT failed_login_count FROM users WHERE id = ?`, [ids.bob]))[0].failed_login_count).toBe(0);
    // a session started at the office is not renewed from home
    const office = (await login(t.http, A, `bob@${A}.test`, PW, OFFICE)).body;
    await renew(office.refreshToken, HOME).expect(401);
    await renew(office.refreshToken, '198.51.100.200').expect(200);
    // another company is not affected
    await login(t.http, B, `admin@${B}.test`, PW, HOME).then((r) => expect(r.status).toBe(200));
    expect((await audit('auth.login_address_refused')).length).toBeGreaterThanOrEqual(2);

    // two-step login and forgot password follow the same list
    const ann = (await login(t.http, A, `ann@${A}.test`, PW, OFFICE)).body.accessToken;
    const { secret } = (await api(ann, OFFICE).post('/auth/two-step/setup').expect(200)).body;
    await api(ann, OFFICE).post('/auth/two-step/confirm', { code: codeAt(fromBase32(secret), stepOf(Date.now())) }).expect(200);
    const challenge = (await login(t.http, A, `ann@${A}.test`, PW, OFFICE)).body.challenge;
    await t.http.post('/api/v1/auth/login/two-step').set('X-Forwarded-For', HOME).send({ challenge, code: codeAt(fromBase32(secret), stepOf(Date.now()) + 1) }).expect(403);
    await t.http.post('/api/v1/auth/password-reset').set('X-Forwarded-For', HOME)
      .send({ tenant: A, email: `ann@${A}.test`, code: codeAt(fromBase32(secret), stepOf(Date.now()) + 1), newPassword: 'other-pass-5678' }).expect(403);

    await settings({ ipAllowlist: '' }, OFFICE).expect(200);
    await login(t.http, A, `bob@${A}.test`, PW, HOME).then((r) => expect(r.status).toBe(200));
  });

  it('asks for the company\'s minimum length and for a new password after the set number of days', async () => {
    await settings({ passwordMinLength: 16, passwordMaxAgeDays: 30 }).expect(200);
    const bob = await token(t.http, A, `bob@${A}.test`, PW);
    expect((await api(bob).get('/auth/me').expect(200)).body.password).toEqual({ minLength: 16, maxAgeDays: 30, changeRequired: false });
    const short = await api(bob).post('/auth/password', { currentPassword: PW, newPassword: 'fifteen-chars-1' }).expect(400);
    expect(short.body.error.message).toMatch(/16 characters/);
    await api(admin).post('/users', { email: `eve@${A}.test`, displayName: 'eve', password: 'fifteen-chars-1', roles: ['agent'] }).expect(400);
    await api(admin).post(`/users/${ids.cat}/password`, { password: 'fifteen-chars-1' }).expect(400);
    await api(admin).post(`/users/${ids.cat}/password`, { password: 'sixteen-chars-12' }).expect(204);

    // dan's password was set 40 days ago: after signing in only changing it is open
    await owner(`UPDATE users SET password_changed_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 40 DAY) WHERE id = ?`, [ids.dan]);
    const dan = (await login(t.http, A, `dan@${A}.test`, PW)).body;
    expect((await api(dan.accessToken).get('/auth/me').expect(200)).body.password.changeRequired).toBe(true);
    const blocked = await api(dan.accessToken).get('/leads').expect(403);
    expect(blocked.body.error.message).toBe('Choose a new password first');
    const fresh = (await api(dan.accessToken).post('/auth/password', { currentPassword: PW, newPassword: 'a-much-longer-pass-99' }).expect(200)).body;
    await api(fresh.accessToken).get('/leads').expect(200);
    expect((await api(fresh.accessToken).get('/auth/me').expect(200)).body.password.changeRequired).toBe(false);
    // the people whose passwords were set recently are not asked
    await api(bob).get('/leads').expect(200);
    await settings({ passwordMinLength: 12, passwordMaxAgeDays: 0 }).expect(200);
  });
});
