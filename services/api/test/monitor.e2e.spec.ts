import { bearer, provision, RUN, startApp, TestApp, token } from './support/harness';

const A = `mo-a-${RUN}`;
const B = `mo-b-${RUN}`;
const PW = 'monitor-pass-1234';

describe('Supervisor overview and broadcast messages (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let adminB: string;
  let agent: string;
  let agentId: string;
  let accountId: string;
  let campaign: { id: string };

  const api = (tok: string) => ({
    get: (p: string) => t.http.get(`/api/v1${p}`).set(bearer(tok)),
    post: (p: string, b: unknown = {}) => t.http.post(`/api/v1${p}`).set(bearer(tok)).send(b as object),
    put: (p: string, b: unknown) => t.http.put(`/api/v1${p}`).set(bearer(tok)).send(b as object),
    delete: (p: string) => t.http.delete(`/api/v1${p}`).set(bearer(tok)),
  });

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin@${A}.test`, PW);
    await provision(t.platformDb, B, `admin@${B}.test`, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    adminB = await token(t.http, B, `admin@${B}.test`, PW);
    agentId = (await api(admin).post('/users', { email: `a1@${A}.test`, displayName: 'Agent One', password: PW, roles: ['agent'] }).expect(201)).body.id;
    agent = await token(t.http, A, `a1@${A}.test`, PW);
    const server = (await api(admin).post('/call-servers', { name: 'PBX', host: '10.0.0.8', port: 8089, sipRealm: 'pbx.example.test' }).expect(201)).body;
    await t.http.put(`/api/v1/call-servers/${server.id}`).set(bearer(admin)).send({ status: 'active' }).expect(200);
    accountId = (await api(admin).post('/softphone-accounts', { userId: agentId, callServerId: server.id, sipId: '3101', password: 'agent-sip-secret-1' }).expect(201)).body.id;
    campaign = (await api(admin).post('/campaigns', { name: 'Floor test' }).expect(201)).body;
    await api(admin).put(`/campaigns/${campaign.id}/agents`, { ids: [agentId] }).expect(200);
  });

  afterAll(async () => t?.close());

  it('shows nobody before anyone is working, and only to a supervisor', async () => {
    const o = (await api(admin).get('/monitor/overview').expect(200)).body;
    expect(o).toMatchObject({ agents: [], byState: {}, totals: { callsToday: 0, activeCalls: 0 }, outcomes: [], broadcast: null });
    await api(agent).get('/monitor/overview').expect(403);
  });

  it('follows an agent through a call, and counts the day', async () => {
    await api(agent).post('/agent/state', { state: 'available' }).expect(200);
    const placed = (await api(agent).post('/softphone/calls', { accountId, destination: '9555512399' }).expect(201)).body;
    const patch = (status: string) => t.http.patch(`/api/v1/softphone/calls/${placed.callId}`).set(bearer(agent)).send({ status });
    await patch('ringing').expect(200);
    let o = (await api(admin).get('/monitor/overview').expect(200)).body;
    expect(o.agents).toEqual([expect.objectContaining({ userId: agentId, displayName: 'Agent One', state: 'ringing', onCall: expect.objectContaining({ direction: 'outbound', number: '9555512399' }) })]);
    expect(o.totals.activeCalls).toBe(1);
    await patch('answered').expect(200);
    o = (await api(admin).get('/monitor/overview').expect(200)).body;
    expect(o.agents[0]).toMatchObject({ state: 'in_call', callsToday: 1, answeredToday: 1 });
    expect(o.byState).toEqual({ in_call: 1 });
    await patch('completed').expect(200);
    o = (await api(admin).get('/monitor/overview').expect(200)).body;
    expect(o.agents[0]).toMatchObject({ state: 'after_call_work', onCall: null, callsToday: 1, answeredToday: 1 });
    expect(o.totals).toMatchObject({ callsToday: 1, answeredToday: 1, activeCalls: 0 });
  });

  it('counts the outcomes recorded today and the figures of a running campaign', async () => {
    await api(admin).post('/leads', { name: 'Floor lead', phone: '9400000001', campaignId: campaign.id }).expect(201);
    await api(admin).post('/leads', { name: 'Floor lead 2', phone: '9400000002', campaignId: campaign.id }).expect(201);
    await api(admin).post(`/campaigns/${campaign.id}/activate`).expect(200);
    const lead = (await api(agent).post('/agent/next-lead').expect(200)).body.lead;
    const noAnswer = (await api(admin).get('/dispositions').expect(200)).body.find((d: { code: string }) => d.code === 'no_answer').id;
    await api(agent).post(`/leads/${lead.id}/disposition`, { dispositionId: noAnswer }).expect(200);
    const o = (await api(admin).get('/monitor/overview').expect(200)).body;
    expect(o.outcomes).toEqual([{ name: 'No Answer', count: 1 }]);
    expect(o.agents.map((a: { lastOutcome: { name: string } | null }) => a.lastOutcome?.name).filter(Boolean).every((n: string) => n === 'No Answer')).toBe(true);
    expect(o.campaigns).toEqual([{ id: campaign.id, name: 'Floor test', callable: 2, waiting: 0, unassigned: 1, callbacksWaiting: 0, outcomesToday: 1 }]);
  });

  it('sends a message every agent can read, until it is cleared, and keeps companies apart', async () => {
    expect((await api(agent).get('/monitor/broadcast').expect(200)).body).toEqual({ id: null });
    await api(agent).post('/monitor/broadcast', { message: 'Hello' }).expect(403);
    await api(admin).post('/monitor/broadcast', { message: 'x' }).expect(400);
    await api(admin).post('/monitor/broadcast', { message: 'Fine', minutes: 0 }).expect(400);
    const sent = (await api(admin).post('/monitor/broadcast', { message: '  Lunch   at 1 pm,  please log out before.  ', minutes: 30 }).expect(201)).body;
    expect(sent.message).toBe('Lunch at 1 pm, please log out before.');
    expect(new Date(sent.expiresAt).getTime() - new Date(sent.createdAt).getTime()).toBeGreaterThan(29 * 60_000);
    expect((await api(agent).get('/monitor/broadcast').expect(200)).body.id).toBe(sent.id);
    expect((await api(admin).get('/monitor/overview').expect(200)).body.broadcast.id).toBe(sent.id);
    // another company neither sees nor clears it
    expect((await api(adminB).get('/monitor/broadcast').expect(200)).body).toEqual({ id: null });
    await api(adminB).delete(`/monitor/broadcast/${sent.id}`).expect(404);
    await api(agent).delete(`/monitor/broadcast/${sent.id}`).expect(403);
    await api(admin).delete(`/monitor/broadcast/${sent.id}`).expect(204);
    await api(admin).delete(`/monitor/broadcast/${sent.id}`).expect(404); // already gone
    expect((await api(agent).get('/monitor/broadcast').expect(200)).body).toEqual({ id: null });
  });
});
