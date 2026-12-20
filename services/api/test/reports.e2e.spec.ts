import { bearer, provision, RUN, startApp, TestApp, token } from './support/harness';
import { REPORTS } from '../src/reports/reports';

const A = `rp-a-${RUN}`;
const B = `rp-b-${RUN}`;
const PW = 'report-pass-1234';

describe('Reports (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let adminB: string;
  let agent: string;
  let agentId: string;
  let campaign: { id: string };
  let accountId: string;
  const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

  const api = (tok: string) => ({
    get: (p: string) => t.http.get(`/api/v1${p}`).set(bearer(tok)),
    post: (p: string, b: unknown = {}) => t.http.post(`/api/v1${p}`).set(bearer(tok)).send(b as object),
    put: (p: string, b: unknown) => t.http.put(`/api/v1${p}`).set(bearer(tok)).send(b as object),
  });

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin@${A}.test`, PW);
    await provision(t.platformDb, B, `admin@${B}.test`, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    adminB = await token(t.http, B, `admin@${B}.test`, PW);
    const team = (await api(admin).post('/teams', { name: 'Sales' }).expect(201)).body;
    agentId = (await api(admin).post('/users', { email: `ag@${A}.test`, displayName: 'Report Agent', password: PW, roles: ['agent'] }).expect(201)).body.id;
    await t.http.put(`/api/v1/teams/${team.id}/members`).set(bearer(admin)).send({ userIds: [agentId] }).expect(200);
    agent = await token(t.http, A, `ag@${A}.test`, PW);
    campaign = (await api(admin).post('/campaigns', { name: 'Report campaign' }).expect(201)).body;
    await api(admin).put(`/campaigns/${campaign.id}/agents`, { ids: [agentId] }).expect(200);
    await api(admin).post(`/campaigns/${campaign.id}/activate`).expect(200);
    const server = (await api(admin).post('/call-servers', { name: 'PBX', host: '10.0.0.8', port: 8089, sipRealm: 'pbx.example.test' }).expect(201)).body;
    await t.http.put(`/api/v1/call-servers/${server.id}`).set(bearer(admin)).send({ status: 'active' }).expect(200);
    accountId = (await api(admin).post('/softphone-accounts', { userId: agentId, callServerId: server.id, sipId: '4001', password: 'agent-sip-secret-1' }).expect(201)).body.id;

    // activity: the agent logs in, takes a break, works two leads and makes one answered call
    await api(agent).post('/agent/state', { state: 'available' }).expect(200);
    await api(agent).post('/agent/state', { state: 'break' }).expect(200);
    await api(agent).post('/agent/state', { state: 'available' }).expect(200);
    const dispo = (await api(admin).get('/dispositions')).body as { id: string; code: string }[];
    const id = (c: string) => dispo.find((d) => d.code === c)!.id;
    for (const [i, outcome] of ['converted', 'not_interested'].entries()) {
      const lead = (await api(admin).post('/leads', { name: `Lead ${i}`, phone: `900000010${i}`, campaignId: campaign.id, assignedUserId: agentId }).expect(201)).body;
      await api(agent).post(`/leads/${lead.id}/disposition`, { dispositionId: id(outcome) }).expect(200);
    }
    const lead = (await api(admin).post('/leads', { name: 'Callback lead', phone: '9000001050', campaignId: campaign.id, assignedUserId: agentId }).expect(201)).body;
    await api(agent).post('/callbacks', { leadId: lead.id, scheduledAt: new Date(Date.now() + 86_400_000).toISOString() }).expect(201);
    await api(admin).post('/dnc', { phone: '9000009999' }).expect(201);
    await api(agent).post('/softphone/calls', { accountId, destination: '9000009999' }).expect(403); // refused call
    const call = (await api(agent).post('/softphone/calls', { accountId, destination: '9555500001' }).expect(201)).body;
    for (const status of ['ringing', 'answered', 'completed']) await t.http.patch(`/api/v1/softphone/calls/${call.callId}`).set(bearer(agent)).send({ status }).expect(200);
    await api(agent).post('/agent/state', { state: 'available' }).expect(200);
  });

  afterAll(async () => t?.close());

  it('lists the thirteen reports', async () => {
    const list = (await api(admin).get('/reports').expect(200)).body;
    expect(list.map((r: { key: string }) => r.key)).toEqual(REPORTS.map((r) => r.key));
    expect(list).toHaveLength(13);
  });

  it('runs every report without error and returns columns and rows', async () => {
    for (const r of REPORTS) {
      const res = await api(admin).get(`/reports/${r.key}?from=${today}&to=${today}`);
      expect(res.status).toBe(200);
      expect(res.body.columns.length).toBeGreaterThan(0);
      expect(Array.isArray(res.body.rows)).toBe(true);
      expect(res.body).toMatchObject({ key: r.key, from: today, to: today });
    }
  });

  it('adds up an agent\'s calls, talk time and outcomes', async () => {
    const res = (await api(admin).get(`/reports/agent-performance?from=${today}&to=${today}`).expect(200)).body;
    const row = res.rows.find((x: { agent: string }) => x.agent === 'Report Agent');
    expect(row).toMatchObject({ team: 'Sales', calls: 1, outbound: 1, answered: 1, outcomes: 2, converted: 1 });
    expect((await api(admin).get(`/reports/team-performance?from=${today}&to=${today}`).expect(200)).body.rows).toEqual([expect.objectContaining({ team: 'Sales', agents: 1, calls: 1, converted: 1 })]);
    expect((await api(admin).get(`/reports/agent-performance?from=${today}&to=${today}&userId=${agentId}`).expect(200)).body.rows).toHaveLength(1);
    expect((await api(admin).get(`/reports/agent-performance?from=${today}&to=${today}&userId=00000000-0000-4000-8000-000000000000`).expect(200)).body.rows).toHaveLength(0);
  });

  it('counts call outcomes, campaign results, callbacks, breaks and refused calls', async () => {
    const disp = (await api(admin).get(`/reports/disposition?from=${today}&to=${today}`).expect(200)).body.rows;
    expect(disp.map((d: { name: string }) => d.name).sort()).toEqual(['Converted', 'Not Interested']);
    expect(disp[0].share).toBe(50);
    const camp = (await api(admin).get(`/reports/campaign-performance?from=${today}&to=${today}&campaignId=${campaign.id}`).expect(200)).body.rows[0];
    expect(camp).toMatchObject({ name: 'Report campaign', leads: 3, converted: 1, notInterested: 1, outcomes: 2, rate: 33.3 });
    expect((await api(admin).get(`/reports/callbacks?from=${today}&to=${today}`).expect(200)).body.rows).toHaveLength(0); // it is tomorrow
    const tomorrow = new Date(Date.now() + 330 * 60_000 + 86_400_000).toISOString().slice(0, 10);
    expect((await api(admin).get(`/reports/callbacks?from=${tomorrow}&to=${tomorrow}`).expect(200)).body.rows).toEqual([expect.objectContaining({ customer: 'Callback lead', status: 'Waiting' })]);
    expect((await api(admin).get(`/reports/breaks?from=${today}&to=${today}`).expect(200)).body.rows).toHaveLength(1);
    expect((await api(admin).get(`/reports/dnc?from=${today}&to=${today}`).expect(200)).body.rows[0]).toMatchObject({ added: 1, blocked: 1, onList: 1 });
    expect((await api(admin).get(`/reports/call-detail?from=${today}&to=${today}`).expect(200)).body.rows).toHaveLength(1);
    const hours = (await api(admin).get(`/reports/hourly-calls?from=${today}&to=${today}`).expect(200)).body.rows;
    expect(hours).toHaveLength(24);
    expect(hours.reduce((a: number, h: { calls: number }) => a + h.calls, 0)).toBe(1);
    expect((await api(admin).get(`/reports/login-logout?from=${today}&to=${today}`).expect(200)).body.rows[0]).toMatchObject({ agent: 'Report Agent', day: today });
    expect((await api(admin).get(`/reports/productivity?from=${today}&to=${today}`).expect(200)).body.rows[0]).toMatchObject({ agent: 'Report Agent', calls: 1 });
  });

  it('searches inside a report and refuses bad filters', async () => {
    expect((await api(admin).get(`/reports/agent-performance?from=${today}&to=${today}&q=nobody`).expect(200)).body.total).toBe(0);
    expect((await api(admin).get(`/reports/agent-performance?from=${today}&to=${today}&q=report`).expect(200)).body.total).toBe(1);
    await api(admin).get('/reports/agent-performance?from=2026-13-40').expect(400);
    await api(admin).get('/reports/agent-performance?from=2026-12-31&to=2026-01-01').expect(400);
    await api(admin).get('/reports/agent-performance?from=2020-01-01&to=2026-01-01').expect(400); // longer than a year
    await api(admin).get('/reports/agent-performance?userId=not-a-uuid').expect(400);
    await api(admin).get('/reports/no-such-report').expect(404);
  });

  it('exports CSV and Excel, and keeps agents out of reports', async () => {
    const csv = await api(admin).get(`/reports/agent-performance/export?format=csv&from=${today}&to=${today}`).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toContain('agent-performance');
    expect(csv.text).toContain('Report Agent');
    expect(csv.text).toContain('Talk time');
    const xlsx = await t.http.get(`/api/v1/reports/dnc/export?format=xlsx&from=${today}&to=${today}`).set(bearer(admin)).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); }).expect(200);
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    await api(admin).get('/reports/dnc/export?format=pdf').expect(400);
    await api(agent).get('/reports').expect(403);
    await api(agent).get(`/reports/dnc/export?format=csv`).expect(403);
  });

  it('shows another company nothing of this one', async () => {
    const res = (await api(adminB).get(`/reports/agent-performance?from=${today}&to=${today}`).expect(200)).body;
    expect(res.rows).toEqual([]);
    expect((await api(adminB).get(`/reports/dnc?from=${today}&to=${today}`).expect(200)).body.rows).toEqual([]);
  });
});
