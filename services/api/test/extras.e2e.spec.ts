import { randomUUID } from 'node:crypto';
import { bearer, ownerConnection, provision, RUN, startApp, TestApp, token } from './support/harness';

const A = `ex-a-${RUN}`;
const B = `ex-b-${RUN}`;
const PW = 'extras-pass-1234';

describe('Customer rating, saved selections, designed reports and alerts (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let adminB: string;
  let ag1: string;
  let ag2: string;
  let tenantId: string;
  let ag1Id: string;
  const calls: { done: string; open: string; other: string } = { done: '', open: '', other: '' };

  const api = (tok: string) => ({
    get: (p: string) => t.http.get(`/api/v1${p}`).set(bearer(tok)),
    post: (p: string, b: unknown = {}) => t.http.post(`/api/v1${p}`).set(bearer(tok)).send(b as object),
    put: (p: string, b: unknown) => t.http.put(`/api/v1${p}`).set(bearer(tok)).send(b as object),
    del: (p: string) => t.http.delete(`/api/v1${p}`).set(bearer(tok)),
  });

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin@${A}.test`, PW);
    await provision(t.platformDb, B, `admin@${B}.test`, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    adminB = await token(t.http, B, `admin@${B}.test`, PW);
    await api(admin).post('/users', { email: `a1@${A}.test`, displayName: 'Agent One', password: PW, roles: ['agent'] }).expect(201);
    await api(admin).post('/users', { email: `a2@${A}.test`, displayName: 'Agent Two', password: PW, roles: ['agent'] }).expect(201);
    ag1 = await token(t.http, A, `a1@${A}.test`, PW);
    ag2 = await token(t.http, A, `a2@${A}.test`, PW);
    const owner = await ownerConnection();
    try {
      const [[tn]] = (await owner.query(`SELECT id FROM tenants WHERE slug = ?`, [A])) as unknown as [{ id: string }[]];
      tenantId = tn.id;
      const [[u1]] = (await owner.query(`SELECT id FROM users WHERE tenant_id = ? AND email = ?`, [tenantId, `a1@${A}.test`])) as unknown as [{ id: string }[]];
      const [[u2]] = (await owner.query(`SELECT id FROM users WHERE tenant_id = ? AND email = ?`, [tenantId, `a2@${A}.test`])) as unknown as [{ id: string }[]];
      ag1Id = u1.id;
      const add = async (user: string, ended: boolean) => {
        const id = randomUUID();
        await owner.query(
          `INSERT INTO call_sessions (id, tenant_id, direction, status, from_number, to_number, user_id, started_at, answered_at, ended_at) VALUES (?, ?, 'outbound', 'completed', '1001', '9810000000', ?, UTC_TIMESTAMP(3) - INTERVAL 5 MINUTE, UTC_TIMESTAMP(3) - INTERVAL 4 MINUTE, ${ended ? 'UTC_TIMESTAMP(3) - INTERVAL 1 MINUTE' : 'NULL'})`,
          [id, tenantId, user]);
        return id;
      };
      calls.done = await add(u1.id, true);
      calls.open = await add(u1.id, false);
      calls.other = await add(u2.id, true);
    } finally { await owner.end(); }
  });

  afterAll(async () => t?.close());

  it('lets the agent of a call, or a supervisor, write down the customer\'s rating', async () => {
    expect((await api(ag1).get(`/call-history/${calls.done}/csat`).expect(200)).body).toEqual({ score: null });
    await api(ag1).put(`/call-history/${calls.done}/csat`, { score: 0 }).expect(400);
    await api(ag1).put(`/call-history/${calls.done}/csat`, { score: 6 }).expect(400);
    await api(ag1).put(`/call-history/${calls.done}/csat`, { score: 'five' }).expect(400);
    await api(ag1).put(`/call-history/${calls.open}/csat`, { score: 5 }).expect(400); // not ended yet
    await api(ag1).put(`/call-history/${calls.other}/csat`, { score: 5 }).expect(404); // another agent's call
    await api(ag1).get(`/call-history/${calls.other}/csat`).expect(404);
    await api(adminB).put(`/call-history/${calls.done}/csat`, { score: 5 }).expect(404); // another company
    const saved = (await api(ag1).put(`/call-history/${calls.done}/csat`, { score: 4, comment: '  quick and polite  ' }).expect(200)).body;
    expect(saved).toMatchObject({ score: 4, comment: 'quick and polite' });
    expect((await api(admin).put(`/call-history/${calls.done}/csat`, { score: 5 }).expect(200)).body.score).toBe(5); // a supervisor may correct it
    await api(admin).put(`/call-history/${calls.other}/csat`, { score: 2 }).expect(200);
    expect((await api(ag1).get(`/call-history/${calls.done}/csat`).expect(200)).body).toMatchObject({ score: 5, recordedBy: expect.any(String) });
  });

  it('adds the ratings up for each agent in a report', async () => {
    const r = (await api(admin).get('/reports/csat').expect(200)).body;
    expect(r.columns.map((c: { key: string }) => c.key)).toEqual(['agent', 'rated', 'average', 'good', 'poor', 'goodShare']);
    expect(r.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ agent: 'Agent One', rated: 1, average: 5, good: 1, poor: 0, goodShare: 100 }),
      expect.objectContaining({ agent: 'Agent Two', rated: 1, average: 2, good: 0, poor: 1, goodShare: 0 }),
    ]));
    expect((await api(adminB).get('/reports/csat').expect(200)).body.rows).toEqual([]);
  });

  it('keeps a person\'s lead selections, shares one only when an administrator says so', async () => {
    await api(ag1).post('/saved-views', { page: 'nowhere', name: 'x', filters: {} }).expect(400);
    await api(ag1).post('/saved-views', { page: 'leads', name: 'x', filters: { password: 'x' } }).expect(400); // not a filter of the page
    await api(ag1).post('/saved-views', { page: 'leads', name: '   ', filters: {} }).expect(400);
    await api(ag1).post('/saved-views', { page: 'leads', name: 'Shared by agent', filters: {}, shared: true }).expect(400);
    const mine = (await api(ag1).post('/saved-views', { page: 'leads', name: 'Hot leads', filters: { status: 'new', q: 'delhi', campaignId: '' } }).expect(201)).body;
    expect(mine).toMatchObject({ name: 'Hot leads', filters: { status: 'new', q: 'delhi' }, shared: false, mine: true });
    const everyones = (await api(admin).post('/saved-views', { page: 'leads', name: 'Open leads', filters: { archived: 'no' }, shared: true }).expect(201)).body;

    expect((await api(ag1).get('/saved-views?page=leads').expect(200)).body.map((v: { name: string }) => v.name)).toEqual(['Hot leads', 'Open leads']);
    expect((await api(ag2).get('/saved-views?page=leads').expect(200)).body.map((v: { name: string }) => v.name)).toEqual(['Open leads']); // not agent one's own
    expect((await api(adminB).get('/saved-views?page=leads').expect(200)).body).toEqual([]);
    await api(ag2).del(`/saved-views/${mine.id}`).expect(404);
    await api(ag1).del(`/saved-views/${everyones.id}`).expect(404); // not theirs to remove
    await api(ag1).del(`/saved-views/${mine.id}`).expect(204);
    await api(admin).del(`/saved-views/${everyones.id}`).expect(204);
  });

  it('keeps a report design, checks what it holds, and keeps it to those who may see reports', async () => {
    const good = { report: 'agent-performance', columns: ['agent', 'calls', 'talk'], days: 30 };
    await api(admin).post('/report-designs', { name: 'x', design: { ...good, report: 'no-such-report' } }).expect(400);
    await api(admin).post('/report-designs', { name: 'x', design: { ...good, columns: [] } }).expect(400);
    await api(admin).post('/report-designs', { name: 'x', design: { ...good, columns: ['a b'] } }).expect(400);
    await api(admin).post('/report-designs', { name: 'x', design: { ...good, days: 0 } }).expect(400);
    await api(admin).post('/report-designs', { name: 'x', design: { ...good, days: 400 } }).expect(400);
    await api(admin).post('/report-designs', { name: 'x', design: { ...good, userId: 'nope' } }).expect(400);
    await api(admin).post('/report-designs', { name: ' ', design: good }).expect(400);
    const saved = (await api(admin).post('/report-designs', { name: 'Weekly talk time', design: { ...good, columns: ['agent', 'calls', 'talk', 'agent'], userId: ag1Id, extra: 'dropped' } }).expect(201)).body;
    expect(saved).toMatchObject({ name: 'Weekly talk time', design: { report: 'agent-performance', columns: ['agent', 'calls', 'talk'], days: 30, userId: ag1Id }, mine: true });
    expect(saved.design.extra).toBeUndefined();
    await api(ag1).get('/report-designs').expect(403); // agents have no reports
    await api(ag1).post('/report-designs', { name: 'x', design: good }).expect(403);
    expect((await api(admin).get('/report-designs').expect(200)).body).toEqual([expect.objectContaining({ id: saved.id, mine: true })]);
    expect((await api(adminB).get('/report-designs').expect(200)).body).toEqual([]);
    await api(ag1).del(`/report-designs/${saved.id}`).expect(403);
    await api(adminB).del(`/report-designs/${saved.id}`).expect(404);
    await api(admin).del(`/report-designs/${saved.id}`).expect(204);
  });

  it('tells a supervisor what needs attention, and only a supervisor', async () => {
    await api(ag1).get('/alerts').expect(403);
    expect((await api(admin).get('/alerts').expect(200)).body).toEqual([]);
    const owner = await ownerConnection();
    try {
      await owner.query(`INSERT INTO agent_states (tenant_id, user_id, state, since) VALUES (?, ?, 'after_call_work', UTC_TIMESTAMP(3) - INTERVAL 25 MINUTE) ON DUPLICATE KEY UPDATE state = 'after_call_work', since = UTC_TIMESTAMP(3) - INTERVAL 25 MINUTE`, [tenantId, ag1Id]);
      for (let i = 0; i < 6; i += 1) await owner.query(`INSERT INTO call_sessions (id, tenant_id, direction, status, user_id, started_at, ended_at) VALUES (?, ?, 'outbound', 'failed', ?, UTC_TIMESTAMP(3) - INTERVAL 10 MINUTE, UTC_TIMESTAMP(3) - INTERVAL 10 MINUTE)`, [randomUUID(), tenantId, ag1Id]);
      const alerts = (await api(admin).get('/alerts').expect(200)).body as { level: string; text: string; link: string }[];
      expect(alerts.map((a) => a.text)).toEqual(expect.arrayContaining([expect.stringMatching(/^Agent One has been in after-call work for 2\d minutes$/), expect.stringMatching(/of the last \d+ calls placed in the past hour failed/)]));
      expect(alerts.every((a) => a.link.startsWith('/'))).toBe(true);
    } finally { await owner.end(); }
    expect((await api(adminB).get('/alerts').expect(200)).body).toEqual([]); // another company's figures are not mixed in
  });

  it('costs calls at the company\'s own rate, and only an administrator sets it', async () => {
    await api(ag1).put('/report-settings/call-rate', { paise: 150 }).expect(403);
    await api(admin).put('/report-settings/call-rate', { paise: -1 }).expect(400);
    await api(admin).put('/report-settings/call-rate', { paise: 150 }).expect(200);
    const r = (await api(admin).get('/reports/call-cost').expect(200)).body;
    const one = r.rows.find((x: { agent: string }) => x.agent === 'Agent One');
    // one answered call of three minutes; the one still open is not charged yet
    expect(one).toMatchObject({ calls: 1, minutes: 3, cost: 4.5, perCall: 4.5 });
    const other = (await api(adminB).get('/reports/call-cost').expect(200)).body;
    expect(other.rows).toEqual([]);
    expect((await api(adminB).get('/report-settings').expect(200)).body.paise).toBe(0);
  });

  it('raises the alarms at the limits the company chose', async () => {
    const texts = async () => (await api(admin).get('/alerts').expect(200)).body.map((a: { text: string }) => a.text).join(' | ');
    await api(ag1).put('/report-settings/alarms', { acwMinutes: 10, chatsWaiting: 0, answerRateMin: 0, availableMin: 0 }).expect(403);
    expect(await texts()).not.toMatch(/below your limit|above your limit/);
    await api(admin).put('/report-settings/alarms', { acwMinutes: 10, chatsWaiting: 0, answerRateMin: 0, availableMin: 5 }).expect(200);
    const owner = await ownerConnection();
    try {
      await owner.query(`INSERT INTO agent_states (tenant_id, user_id, state, since) VALUES (?, ?, 'available', UTC_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE state = 'available'`, [tenantId, ag1Id]);
    } finally { await owner.end(); }
    expect(await texts()).toContain('Agents available now: 1, below your limit of 5');
    // the rate set before is still there
    expect((await api(admin).get('/report-settings').expect(200)).body).toMatchObject({ paise: 150, availableMin: 5 });
  });
});
