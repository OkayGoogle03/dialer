import { bearer, ownerConnection, provision, RUN, startApp, TestApp, token } from './support/harness';

const A = `wf-a-${RUN}`;
const B = `wf-b-${RUN}`;
const PW = 'workforce-pass-1234';
const istDay = (offset = 0) => new Date(Date.now() + 330 * 60_000 + offset * 86_400_000).toISOString().slice(0, 10);

describe('Workforce planning: shifts, forecast and who is at work (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let adminB: string;
  let agent: string;
  let agentId: string;

  const api = (tok: string) => ({
    get: (p: string) => t.http.get(`/api/v1${p}`).set(bearer(tok)),
    post: (p: string, b: unknown = {}) => t.http.post(`/api/v1${p}`).set(bearer(tok)).send(b as object),
    del: (p: string) => t.http.delete(`/api/v1${p}`).set(bearer(tok)),
  });
  const week = () => api(admin).get(`/workforce/week?from=${istDay()}`).expect(200).then((r) => r.body);

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin@${A}.test`, PW);
    await provision(t.platformDb, B, `admin@${B}.test`, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    adminB = await token(t.http, B, `admin@${B}.test`, PW);
    agentId = (await api(admin).post('/users', { email: `a1@${A}.test`, displayName: 'Agent One', password: PW, roles: ['agent'] }).expect(201)).body.id;
    agent = await token(t.http, A, `a1@${A}.test`, PW);
  });

  afterAll(async () => t?.close());

  it('adds shifts once, leaving out any that run into another, and only for this company', async () => {
    const all = { userIds: [agentId], days: [istDay()], start: '00:00', end: '23:59' };
    await api(agent).post('/workforce/shifts', all).expect(403);
    await api(adminB).post('/workforce/shifts', all).expect(400); // not one of their people
    await api(admin).post('/workforce/shifts', all).expect(200, { added: 1, skipped: 0 });
    await api(admin).post('/workforce/shifts', { ...all, start: '09:00', end: '10:00' }).expect(200, { added: 0, skipped: 1 });
    const w = await week();
    expect(w.shifts).toEqual([expect.objectContaining({ userId: agentId, day: istDay(), start: '00:00', end: '23:59' })]);
    expect((await api(adminB).get(`/workforce/week?from=${istDay()}`).expect(200)).body.shifts).toEqual([]);
    await api(adminB).del(`/workforce/shifts/${w.shifts[0].id}`).expect(404);
    expect((await api(agent).get('/workforce/mine').expect(200)).body).toEqual([{ day: istDay(), start: '00:00', end: '23:59' }]);
  });

  it('copies a week forward, and a night shift ends the next day', async () => {
    await api(admin).post('/workforce/shifts', { userIds: [agentId], days: [istDay(14)], start: '22:00', end: '06:00' }).expect(200, { added: 1, skipped: 0 });
    await api(admin).post('/workforce/copy-week', { from: istDay(21) }).expect(200, { added: 1, skipped: 0 });
    const copied = (await api(admin).get(`/workforce/week?from=${istDay(21)}`).expect(200)).body.shifts;
    expect(copied).toEqual([expect.objectContaining({ day: istDay(21), start: '22:00', end: '06:00' })]);
    const plan = (await api(admin).get(`/workforce/forecast?from=${istDay(21)}`).expect(200)).body;
    expect(plan.days[0].hours.map((h: { hour: number }) => h.hour)).toEqual([22, 23]);
    expect(plan.days[1].hours.map((h: { hour: number }) => h.hour)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('expects what the same day and hour brought before', async () => {
    const s = (await api(admin).get('/workforce/week?from=' + istDay()).expect(200)).body;
    expect(s.agents.map((a: { name: string }) => a.name)).toContain('Agent One');
    const db = await ownerConnection();
    try {
      // four incoming calls at 11:00 local, one week ago
      for (let i = 0; i < 4; i++) {
        const started = new Date(Date.parse(`${istDay(-7)}T11:0${i}:00Z`) - 330 * 60_000);
        await db.query(
          `INSERT INTO call_sessions (id, tenant_id, user_id, direction, status, from_number, to_number, started_at, answered_at, ended_at)
           SELECT UUID(), t.id, ?, 'inbound', 'completed', '+919000000000', '100', ?, ?, ? FROM tenants t WHERE t.slug = ?`,
          [agentId, started, started, new Date(started.getTime() + 120_000), A]);
      }
      // left in after-call work for a day: not work, so it must not lengthen the calls
      const left = new Date(Date.parse(`${istDay(-6)}T03:00:00Z`));
      await db.query(
        `INSERT INTO agent_state_log (id, tenant_id, user_id, state, started_at, ended_at)
         SELECT UUID(), t.id, ?, 'after_call_work', ?, ? FROM tenants t WHERE t.slug = ?`,
        [agentId, left, new Date(left.getTime() + 86_400_000), A]);
    } finally { await db.end(); }
    const plan = (await api(admin).get(`/workforce/forecast?from=${istDay()}&weeks=1&shrinkage=0`).expect(200)).body;
    expect(plan.callSeconds).toBe(120);
    expect(plan.days[0].hours.find((h: { hour: number }) => h.hour === 11)).toMatchObject({ calls: 4, planned: 1 });
    expect(plan.days[0].hours.find((h: { hour: number }) => h.hour === 11).required).toBeGreaterThan(0);
  });

  it('shows who has not signed in, and exports the plan', async () => {
    const today = (await api(admin).get('/workforce/today').expect(200)).body;
    expect(today.rows).toEqual([expect.objectContaining({ userId: agentId, start: '00:00', status: 'absent' })]);
    const file = await api(admin).get(`/workforce/export?from=${istDay()}`).expect(200);
    expect(file.headers['content-disposition']).toContain(`workforce_${istDay()}.xlsx`);
    await api(agent).get(`/workforce/export?from=${istDay()}`).expect(403);
    await api(admin).get('/workforce/week?from=2026-13-40').expect(400);
  });
});
