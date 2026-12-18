import { bearer, nextIp, ownerConnection, provision, RUN, startApp, TestApp, token } from './support/harness';

const A = `mk-a-${RUN}`;
const PW = 'masking-pass-1234';
const PHONE = '+919876543210';
const MASKED = '+919••••••210';

describe('Hiding customers\' numbers from agents (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let agent: string;
  let other: string;
  let agentId: string;
  let accountId: string;
  let leadId: string;
  let tenantId: string;

  const api = (tok: string) => ({
    get: (p: string) => t.http.get(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', nextIp()),
    post: (p: string, b: unknown = {}) => t.http.post(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', nextIp()).send(b as object),
    put: (p: string, b: unknown) => t.http.put(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', nextIp()).send(b as object),
  });
  const setMasking = (on: boolean) => api(admin).put('/security/settings', { requireTwoStep: false, maskNumbers: on, autoScoreCalls: false }).expect(200);

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin@${A}.test`, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    tenantId = (await api(admin).get('/auth/me').expect(200)).body.tenant.id;
    agentId = (await api(admin).post('/users', { email: `a1@${A}.test`, displayName: 'Agent One', password: PW, roles: ['agent'] }).expect(201)).body.id;
    await api(admin).post('/users', { email: `a2@${A}.test`, displayName: 'Agent Two', password: PW, roles: ['agent'] }).expect(201);
    agent = await token(t.http, A, `a1@${A}.test`, PW);
    other = await token(t.http, A, `a2@${A}.test`, PW);
    leadId = (await api(admin).post('/leads', { name: 'Asha Rao', phone: PHONE, assignedUserId: agentId }).expect(201)).body.id;
    const server = (await api(admin).post('/call-servers', { name: 'PBX', host: '10.0.0.5', port: 8089, sipRealm: 'pbx.example.test' }).expect(201)).body;
    await t.http.put(`/api/v1/call-servers/${server.id}`).set(bearer(admin)).send({ status: 'active' }).expect(200);
    accountId = (await api(admin).post('/softphone-accounts', { userId: agentId, callServerId: server.id, sipId: '3301', password: 'agent-sip-secret-1' }).expect(201)).body.id;
  });

  afterAll(async () => t?.close());

  it('shows full numbers until the company asks for them to be hidden', async () => {
    const list = (await api(agent).get('/leads').expect(200)).body.items;
    expect(list.map((l: { phone: string }) => l.phone)).toEqual([PHONE]);
    expect((await api(agent).get('/auth/me').expect(200)).body.maskNumbers).toBe(false);
  });

  it('hides them from agents in leads, search, export and the single lead, and not from administrators', async () => {
    await api(agent).put('/security/settings', { requireTwoStep: false, maskNumbers: true, autoScoreCalls: false }).expect(403);
    await setMasking(true);
    expect((await api(agent).get('/auth/me').expect(200)).body.maskNumbers).toBe(true);
    expect((await api(agent).get('/leads').expect(200)).body.items[0].phone).toBe(MASKED);
    expect((await api(agent).get(`/leads/${leadId}`).expect(200)).body.phone).toBe(MASKED);
    // finding a lead by its digits would reveal the number a guess at a time
    expect((await api(agent).get('/leads?q=98765').expect(200)).body.total).toBe(0);
    expect((await api(agent).get('/leads?q=Asha').expect(200)).body.total).toBe(1);
    const csv = (await api(agent).get('/leads/export').expect(200)).text;
    expect(csv).toContain(MASKED);
    expect(csv).not.toContain('9876543210');
    // the people who see every agent's calls keep full numbers, and can search by them
    expect((await api(admin).get('/leads').expect(200)).body.items[0].phone).toBe(PHONE);
    expect((await api(admin).get('/leads?q=98765').expect(200)).body.total).toBe(1);
    expect((await api(admin).get('/leads/export').expect(200)).text).toContain('9876543210');
  });

  it('hides them in callbacks, the Do Not Call list and consent records', async () => {
    const cb = (await api(admin).get('/dispositions').expect(200)).body.find((d: { code: string }) => d.code === 'callback').id;
    await api(agent).post(`/leads/${leadId}/disposition`, { dispositionId: cb, nextFollowUpAt: new Date(Date.now() + 3_600_000).toISOString() }).expect(200);
    expect((await api(agent).get('/callbacks').expect(200)).body.items[0].leadPhone).toBe(MASKED);
    expect((await api(admin).get('/callbacks?scope=all').expect(200)).body.items[0].leadPhone).toBe(PHONE);
    await api(admin).post('/dnc', { phone: '9123456780', reason: 'asked not to be called' }).expect(201);
    expect((await api(agent).get('/dnc').expect(200)).body.items[0].phone).toMatch(/^\+919•+780$/);
    expect((await api(agent).get('/dnc?q=91234').expect(200)).body.total).toBe(0);
    expect((await api(admin).get('/dnc?q=91234').expect(200)).body.total).toBe(1);
    await api(agent).get('/dnc/export').expect(403); // agents cannot export the list at all
    expect((await api(admin).get('/dnc/export').expect(200)).text).toContain('9123456780');
    await api(admin).post('/consents', { phone: '9123456781', type: 'calling', status: 'granted', source: 'web form' }).expect(201);
    expect((await api(agent).get('/consents').expect(200)).body.items[0].phone).toMatch(/•/);
  });

  it('hides the number in call history and in recent calls, and the full history stays with supervisors', async () => {
    const placed = (await api(agent).post('/softphone/calls', { accountId, destination: '9555512345' }).expect(201)).body;
    for (const status of ['ringing', 'answered', 'completed']) await t.http.patch(`/api/v1/softphone/calls/${placed.callId}`).set(bearer(agent)).send({ status }).expect(200);
    const mine = (await api(agent).get('/call-history').expect(200)).body.items[0];
    expect(mine.otherNumber).not.toContain('9555512345');
    expect(mine.otherNumber).toMatch(/•/);
    expect(String(mine.entered)).toMatch(/•/);
    expect((await api(agent).get('/call-history?search=95555').expect(200)).body.items).toHaveLength(0);
    const recent = (await api(agent).get('/softphone/calls').expect(200)).body.items[0];
    expect(recent.dialed).toMatch(/•/);
    expect(String(recent.entered)).toMatch(/•/);
    const full = (await api(admin).get('/call-history?tab=dialled').expect(200)).body.items[0];
    expect(String(full.otherNumber)).toContain('9555512345');
  });

  it('gives the number to call only to the agent who owns the lead, and writes each time to the audit log', async () => {
    await api(agent).post('/agent/dial-target', {}).expect(400);
    await api(agent).post('/agent/dial-target', { leadId, callId: leadId }).expect(400);
    expect((await api(agent).post('/agent/dial-target', { leadId }).expect(200)).body).toEqual({ number: PHONE });
    await api(other).post('/agent/dial-target', { leadId }).expect(404); // not this agent's lead
    await api(agent).post('/agent/dial-target', { leadId: '00000000-0000-4000-8000-000000000000' }).expect(404);
    const c = await ownerConnection();
    try {
      const [rows] = await c.query(`SELECT actor_user_id, entity_id FROM audit_logs WHERE tenant_id = ? AND action = 'number.revealed_for_call'`, [tenantId]);
      expect(rows).toEqual([{ actor_user_id: agentId, entity_id: leadId }]);
    } finally { await c.end(); }
  });

  it('shows full numbers again when the company turns it off', async () => {
    await setMasking(false);
    expect((await api(agent).get('/leads').expect(200)).body.items[0].phone).toBe(PHONE);
    expect((await api(agent).get('/leads?q=98765').expect(200)).body.total).toBe(1);
  });
});
