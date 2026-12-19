import { bearer, nextIp, provision, RUN, startApp, TestApp, token } from './support/harness';

const A = `ln-a-${RUN}`;
const B = `ln-b-${RUN}`;
const PW = 'lead-numbers-pass-1';
const MAIN = '+919810000001';
const MASKED_SECOND = '+919••••••002';

describe('Several numbers for one lead (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let agent: string;
  let other: string;
  let adminB: string;
  let agentId: string;
  let leadId: string;
  let secondId: string;

  const api = (tok: string) => ({
    get: (p: string) => t.http.get(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', nextIp()),
    post: (p: string, b: unknown = {}) => t.http.post(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', nextIp()).send(b as object),
    put: (p: string, b: unknown) => t.http.put(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', nextIp()).send(b as object),
    del: (p: string) => t.http.delete(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', nextIp()),
  });

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin@${A}.test`, PW);
    await provision(t.platformDb, B, `admin@${B}.test`, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    adminB = await token(t.http, B, `admin@${B}.test`, PW);
    agentId = (await api(admin).post('/users', { email: `a1@${A}.test`, displayName: 'Agent One', password: PW, roles: ['agent'] }).expect(201)).body.id;
    await api(admin).post('/users', { email: `a2@${A}.test`, displayName: 'Agent Two', password: PW, roles: ['agent'] }).expect(201);
    agent = await token(t.http, A, `a1@${A}.test`, PW);
    other = await token(t.http, A, `a2@${A}.test`, PW);
    leadId = (await api(admin).post('/leads', { name: 'Asha Rao', phone: MAIN, assignedUserId: agentId }).expect(201)).body.id;
  });

  afterAll(async () => t?.close());

  it('keeps other numbers in order, refuses bad, repeated and taken ones, and caps them at four', async () => {
    expect((await api(agent).get(`/leads/${leadId}/numbers`).expect(200)).body).toEqual([]);
    const second = (await api(agent).post(`/leads/${leadId}/numbers`, { phone: '98 1000 0002', label: 'Husband' }).expect(201)).body;
    secondId = second.id;
    expect(second).toMatchObject({ phone: '+919810000002', label: 'Husband' });
    await api(agent).post(`/leads/${leadId}/numbers`, { phone: '12345' }).expect(400);
    await api(agent).post(`/leads/${leadId}/numbers`, { phone: MAIN }).expect(409); // it is the main number
    await api(agent).post(`/leads/${leadId}/numbers`, { phone: '9810000002' }).expect(409); // already kept
    // another lead's main number, and another lead's extra number, are taken
    const lead2 = (await api(admin).post('/leads', { name: 'Ravi', phone: '9810000050' }).expect(201)).body.id;
    await api(admin).post(`/leads/${leadId}/numbers`, { phone: '9810000050' }).expect(409);
    await api(admin).post(`/leads/${lead2}/numbers`, { phone: '9810000002' }).expect(409);
    // and a new lead cannot reuse a number kept as an extra, by create, by edit or by import
    await api(admin).post('/leads', { name: 'Dup', phone: '9810000002' }).expect(409);
    await t.http.patch(`/api/v1/leads/${lead2}`).set(bearer(admin)).send({ phone: '9810000002' }).expect(409);
    for (const n of ['9810000003', '9810000004', '9810000005']) await api(agent).post(`/leads/${leadId}/numbers`, { phone: n }).expect(201);
    await api(agent).post(`/leads/${leadId}/numbers`, { phone: '9810000006' }).expect(400); // four at most
    const all = (await api(agent).get(`/leads/${leadId}/numbers`).expect(200)).body;
    expect(all.map((n: { phone: string }) => n.phone)).toEqual(['+919810000002', '+919810000003', '+919810000004', '+919810000005']);
  });

  it('finds the lead when one of its other numbers calls in', async () => {
    const found = (await api(agent).get('/agent/caller?phone=9810000003').expect(200)).body;
    expect(found).toMatchObject({ found: true, leadId });
  });

  it('is private to the agent who owns the lead and to the company', async () => {
    await api(other).get(`/leads/${leadId}/numbers`).expect(404);
    await api(other).post(`/leads/${leadId}/numbers`, { phone: '9810000090' }).expect(404);
    await api(other).del(`/leads/${leadId}/numbers/${secondId}`).expect(404);
    await api(adminB).get(`/leads/${leadId}/numbers`).expect(404);
    await api(adminB).del(`/leads/${leadId}/numbers/${secondId}`).expect(404);
    // the same digits are free in another company
    const lead = (await api(adminB).post('/leads', { name: 'Other co', phone: '9810000002' }).expect(201)).body.id;
    await api(adminB).post(`/leads/${lead}/numbers`, { phone: '9810000003' }).expect(201);
  });

  it('hides them from agents when the company asks for it, and gives the real one only to call', async () => {
    await api(admin).put('/security/settings', { requireTwoStep: false, maskNumbers: true, autoScoreCalls: false }).expect(200);
    const list = (await api(agent).get(`/leads/${leadId}/numbers`).expect(200)).body;
    expect(list[0].phone).toBe(MASKED_SECOND);
    expect((await api(admin).get(`/leads/${leadId}/numbers`).expect(200)).body[0].phone).toBe('+919810000002');
    expect((await api(agent).post('/agent/dial-target', { leadId, numberId: list[1].id }).expect(200)).body).toEqual({ number: '+919810000003' });
    expect((await api(agent).post('/agent/dial-target', { leadId }).expect(200)).body).toEqual({ number: MAIN });
    await api(other).post('/agent/dial-target', { leadId, numberId: list[1].id }).expect(404);
    await api(agent).post('/agent/dial-target', { leadId, numberId: '00000000-0000-4000-8000-000000000000' }).expect(404);
    await api(agent).post('/agent/dial-target', { callId: leadId, numberId: list[1].id }).expect(400);
    await api(admin).put('/security/settings', { requireTwoStep: false, maskNumbers: false, autoScoreCalls: false }).expect(200);
  });

  it('removes a number, writes it to the history, and frees the numbers when the lead is deleted', async () => {
    await api(agent).del(`/leads/${leadId}/numbers/${secondId}`).expect(204);
    await api(agent).del(`/leads/${leadId}/numbers/${secondId}`).expect(404);
    expect((await api(agent).get(`/leads/${leadId}/numbers`).expect(200)).body).toHaveLength(3);
    const history = (await api(agent).get(`/leads/${leadId}`).expect(200)).body.history.map((h: { summary: string }) => h.summary);
    expect(history).toEqual(expect.arrayContaining(['Another number added', 'A number was removed']));
    await api(admin).post(`/leads/${leadId}/archive`).expect(200);
    await api(admin).post(`/leads/${leadId}/numbers`, { phone: '9810000077' }).expect(400); // archived
    await api(admin).del(`/leads/${leadId}`).expect(204);
    await api(admin).post('/leads', { name: 'Reuses a freed number', phone: '9810000003' }).expect(201);
  });
});
