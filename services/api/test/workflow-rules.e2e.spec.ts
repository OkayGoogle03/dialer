import { bearer, nextIp, provision, RUN, startApp, TestApp, token } from './support/harness';

const A = `wf-a-${RUN}`;
const B = `wf-b-${RUN}`;
const PW = 'workflow-pass-12';

describe('Automatic rules after an outcome is saved (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let agent: string;
  let adminB: string;
  let agentId: string;
  let noAnswer: string;
  let interested: string;

  const api = (tok: string) => ({
    get: (p: string) => t.http.get(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', nextIp()),
    post: (p: string, b: unknown = {}) => t.http.post(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', nextIp()).send(b as object),
    put: (p: string, b: unknown) => t.http.put(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', nextIp()).send(b as object),
    del: (p: string) => t.http.delete(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', nextIp()),
  });
  const newLead = async (phone: string) => (await api(admin).post('/leads', { name: `Lead ${phone}`, phone, assignedUserId: agentId }).expect(201)).body.id as string;
  const history = async (id: string) => (await api(agent).get(`/leads/${id}`).expect(200)).body.history.map((h: { summary: string }) => h.summary) as string[];

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin@${A}.test`, PW);
    await provision(t.platformDb, B, `admin@${B}.test`, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    adminB = await token(t.http, B, `admin@${B}.test`, PW);
    agentId = (await api(admin).post('/users', { email: `a1@${A}.test`, displayName: 'Agent One', password: PW, roles: ['agent'] }).expect(201)).body.id;
    agent = await token(t.http, A, `a1@${A}.test`, PW);
    noAnswer = (await api(admin).post('/dispositions', { code: 'wf_no_answer', name: 'Did not answer', leadStatus: 'no_answer', requiresCallback: false }).expect(201)).body.id;
    interested = (await api(admin).post('/dispositions', { code: 'wf_interested', name: 'Wants more', leadStatus: 'interested', requiresCallback: false }).expect(201)).body.id;
  });

  afterAll(async () => t?.close());

  it('is for administrators, checks what a rule needs, and keeps companies apart', async () => {
    await api(agent).get('/workflow-rules').expect(403);
    await api(agent).post('/workflow-rules', { name: 'x', dispositionId: noAnswer, action: 'notice', message: 'm' }).expect(403);
    await api(admin).post('/workflow-rules', { name: 'x', dispositionId: noAnswer, action: 'callback' }).expect(400);
    await api(admin).post('/workflow-rules', { name: 'x', dispositionId: noAnswer, action: 'callback', callbackHours: 500 }).expect(400);
    await api(admin).post('/workflow-rules', { name: 'x', dispositionId: noAnswer, action: 'status' }).expect(400);
    await api(admin).post('/workflow-rules', { name: 'x', dispositionId: noAnswer, action: 'status', status: 'bogus' }).expect(400);
    await api(admin).post('/workflow-rules', { name: 'x', dispositionId: noAnswer, action: 'notice' }).expect(400);
    await api(admin).post('/workflow-rules', { name: 'x', dispositionId: '00000000-0000-4000-8000-000000000000', action: 'notice', message: 'm' }).expect(400);
    await api(adminB).post('/workflow-rules', { name: 'x', dispositionId: noAnswer, action: 'notice', message: 'm' }).expect(400); // another company's outcome
    expect((await api(admin).get('/workflow-rules').expect(200)).body).toEqual([]);
  });

  it('plans a callback, changes the status and tells the supervisors, and writes each to the lead history', async () => {
    const cb = (await api(admin).post('/workflow-rules', { name: 'Try again tomorrow', dispositionId: noAnswer, action: 'callback', callbackHours: 24 }).expect(201)).body;
    expect(cb).toMatchObject({ action: 'callback', callbackHours: 24, dispositionName: 'Did not answer', active: true });
    await api(admin).post('/workflow-rules', { name: 'Hot lead', dispositionId: interested, action: 'status', status: 'converted' }).expect(201);
    await api(admin).post('/workflow-rules', { name: 'Look at this', dispositionId: interested, action: 'notice', message: 'A customer wants more' }).expect(201);

    const l1 = await newLead('9840000001');
    await api(agent).post(`/leads/${l1}/disposition`, { dispositionId: noAnswer }).expect(200);
    const callbacks = (await api(agent).get('/callbacks').expect(200)).body;
    const mine = (callbacks.items ?? callbacks).filter((c: { leadId: string }) => c.leadId === l1);
    expect(mine).toHaveLength(1);
    expect(new Date(mine[0].scheduledAt).getTime() - Date.now()).toBeGreaterThan(23 * 3_600_000);
    expect(await history(l1)).toEqual(expect.arrayContaining(['Rule "Try again tomorrow": callback planned in 24 hours']));

    const l2 = await newLead('9840000002');
    await api(agent).post(`/leads/${l2}/disposition`, { dispositionId: interested }).expect(200);
    expect((await api(agent).get(`/leads/${l2}`).expect(200)).body.status).toBe('converted'); // the rule has the last word on status
    expect(await history(l2)).toEqual(expect.arrayContaining(['Rule "Hot lead": status changed to converted', 'Rule "Look at this": supervisors told']));

    const alerts = (await api(admin).get('/alerts').expect(200)).body as { text: string; noticeId?: string }[];
    const notice = alerts.find((a) => a.noticeId);
    expect(notice?.text).toContain('A customer wants more');
    expect(notice?.text).toContain('Lead 9840000002');
    await api(agent).get('/alerts').expect(403);
    expect((await api(adminB).get('/alerts').expect(200)).body.filter((a: { noticeId?: string }) => a.noticeId)).toHaveLength(0);
    await api(adminB).post(`/alerts/notices/${notice!.noticeId}/resolve`).expect(404);
    await api(admin).post(`/alerts/notices/${notice!.noticeId}/resolve`).expect(204);
    await api(admin).post(`/alerts/notices/${notice!.noticeId}/resolve`).expect(404);
    expect((await api(admin).get('/alerts').expect(200)).body.filter((a: { noticeId?: string }) => a.noticeId)).toHaveLength(0);
  });

  it('lets the agent\'s own callback time win, and does nothing when a rule is off or deleted', async () => {
    const l = await newLead('9840000003');
    const when = new Date(Date.now() + 2 * 3_600_000).toISOString();
    await api(agent).post(`/leads/${l}/disposition`, { dispositionId: noAnswer, nextFollowUpAt: when }).expect(200);
    const cbs = ((await api(agent).get('/callbacks').expect(200)).body.items ?? []).filter((c: { leadId: string }) => c.leadId === l);
    expect(cbs).toHaveLength(1);
    expect(Math.abs(new Date(cbs[0].scheduledAt).getTime() - new Date(when).getTime())).toBeLessThan(1000);
    expect((await history(l)).some((s) => s.startsWith('Rule "Try again'))).toBe(false);

    const rules = (await api(admin).get('/workflow-rules').expect(200)).body as { id: string; name: string }[];
    const off = rules.find((r) => r.name === 'Try again tomorrow')!;
    await api(admin).put(`/workflow-rules/${off.id}/active`, { active: false }).expect(204);
    const l4 = await newLead('9840000004');
    await api(agent).post(`/leads/${l4}/disposition`, { dispositionId: noAnswer }).expect(200);
    expect((await history(l4)).some((s) => s.startsWith('Rule "'))).toBe(false);
    await api(adminB).put(`/workflow-rules/${off.id}/active`, { active: true }).expect(404);
    await api(adminB).del(`/workflow-rules/${off.id}`).expect(404);
    await api(admin).del(`/workflow-rules/${off.id}`).expect(204);
    await api(admin).del(`/workflow-rules/${off.id}`).expect(404);
  });
});
