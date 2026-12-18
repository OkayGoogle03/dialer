import { bearer, ownerConnection, provision, RUN, startApp, TestApp, token } from './support/harness';

const A = `dr-a-${RUN}`;
const B = `dr-b-${RUN}`;
const PW = 'rules-pass-1234';

describe('Dialing rules, attempts and skills (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let adminB: string;
  let ag: string;
  let agId: string;
  let noAnswer: string;
  let phone = 9_300_000_000;
  const started: string[] = [];

  const api = (tok: string) => ({
    get: (p: string) => t.http.get(`/api/v1${p}`).set(bearer(tok)),
    post: (p: string, b: unknown = {}) => t.http.post(`/api/v1${p}`).set(bearer(tok)).send(b as object),
    put: (p: string, b: unknown) => t.http.put(`/api/v1${p}`).set(bearer(tok)).send(b as object),
    patch: (p: string, b: unknown) => t.http.patch(`/api/v1${p}`).set(bearer(tok)).send(b as object),
    delete: (p: string) => t.http.delete(`/api/v1${p}`).set(bearer(tok)),
  });
  const owner = async (sql: string, args: unknown[]) => { const c = await ownerConnection(); try { await c.query(sql, args); } finally { await c.end(); } };

  /** A running campaign with one lead and the agent on it. */
  async function running(name: string, rules: Record<string, unknown>) {
    const c = (await api(admin).post('/campaigns', { name, ...rules }).expect(201)).body;
    await api(admin).put(`/campaigns/${c.id}/agents`, { ids: [agId] }).expect(200);
    const lead = (await api(admin).post('/leads', { name: `${name} lead`, phone: String(++phone), campaignId: c.id }).expect(201)).body;
    await api(admin).post(`/campaigns/${c.id}/activate`).expect(200);
    started.push(c.id);
    return { campaign: c, lead };
  }
  const attempt = (leadId: string) => api(ag).post(`/leads/${leadId}/disposition`, { dispositionId: noAnswer }).expect(200);
  const next = () => api(ag).post('/agent/next-lead');
  const status = async (leadId: string) => (await api(admin).get(`/leads/${leadId}`).expect(200)).body;

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin@${A}.test`, PW);
    await provision(t.platformDb, B, `admin@${B}.test`, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    adminB = await token(t.http, B, `admin@${B}.test`, PW);
    agId = (await api(admin).post('/users', { email: `a1@${A}.test`, displayName: 'Agent One', password: PW, roles: ['agent'] }).expect(201)).body.id;
    ag = await token(t.http, A, `a1@${A}.test`, PW);
    noAnswer = (await api(admin).get('/dispositions').expect(200)).body.find((d: { code: string }) => d.code === 'no_answer').id;
  });

  // a finished case must not leave its leads for the next one
  afterEach(async () => { while (started.length) await api(admin).post(`/campaigns/${started.pop()}/stop`); });

  afterAll(async () => t?.close());

  it('keeps the rules on the campaign, checks them, and starts with none', async () => {
    const plain = (await api(admin).post('/campaigns', { name: 'No rules' }).expect(201)).body;
    expect(plain).toMatchObject({ maxAttempts: null, maxAttemptsPerDay: null, maxDaysAfterFirst: null, minGapMinutes: null, whenExhausted: 'expired', skillId: null });
    const ruled = (await api(admin).post('/campaigns', { name: 'Ruled', maxAttempts: 4, maxAttemptsPerDay: 2, maxDaysAfterFirst: 10, minGapMinutes: 60, whenExhausted: 'failed' }).expect(201)).body;
    expect(ruled).toMatchObject({ maxAttempts: 4, maxAttemptsPerDay: 2, maxDaysAfterFirst: 10, minGapMinutes: 60, whenExhausted: 'failed' });
    const cleared = (await api(admin).patch(`/campaigns/${ruled.id}`, { maxAttempts: null, minGapMinutes: 30 }).expect(200)).body;
    expect(cleared).toMatchObject({ maxAttempts: null, minGapMinutes: 30, maxAttemptsPerDay: 2 });
    await api(admin).post('/campaigns', { name: 'Zero', maxAttempts: 0 }).expect(400);
    await api(admin).post('/campaigns', { name: 'Odd', whenExhausted: 'deleted' }).expect(400);
    await api(admin).post('/campaigns', { name: 'Nobody', skillId: '00000000-0000-4000-8000-000000000000' }).expect(400);
  });

  it('takes a lead off the list once its attempts are used up, and says so in its history', async () => {
    const { campaign, lead } = await running('Two tries', { maxAttempts: 2, whenExhausted: 'failed' });
    expect((await next().expect(200)).body.lead.id).toBe(lead.id);
    await attempt(lead.id);
    expect((await next().expect(200)).body.lead.id).toBe(lead.id); // one try left
    await attempt(lead.id);
    await next().expect(404);
    const after = await status(lead.id);
    expect(after.status).toBe('failed');
    expect(after.history.map((h: { kind: string }) => h.kind)).toContain('failed');
    expect((await api(admin).get(`/campaigns/${campaign.id}/queue`).expect(200)).body).toMatchObject({ callable: 0, waiting: 0, byStatus: { failed: 1 } });
  });

  it('holds a lead back for the gap between attempts, then offers it again', async () => {
    const { campaign, lead } = await running('Gap', { minGapMinutes: 30 });
    await next().expect(200);
    await attempt(lead.id);
    await next().expect(404);
    expect((await api(admin).get(`/campaigns/${campaign.id}/queue`).expect(200)).body).toMatchObject({ callable: 0, waiting: 1 });
    await owner(`UPDATE leads SET last_attempt_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 31 MINUTE) WHERE id = ?`, [lead.id]);
    expect((await next().expect(200)).body.lead.id).toBe(lead.id);
    expect((await api(admin).get(`/campaigns/${campaign.id}/queue`).expect(200)).body).toMatchObject({ callable: 1, waiting: 0 });
  });

  it('allows only so many attempts a day, and starts again the next day', async () => {
    const { lead } = await running('Per day', { maxAttemptsPerDay: 1 });
    await next().expect(200);
    await attempt(lead.id);
    await next().expect(404);
    await owner(`UPDATE leads SET day_attempts_on = '2020-01-01' WHERE id = ?`, [lead.id]);
    expect((await next().expect(200)).body.lead.id).toBe(lead.id);
  });

  it('expires a lead that is older than the days allowed since its first attempt', async () => {
    const { lead } = await running('Few days', { maxDaysAfterFirst: 2 });
    await next().expect(200);
    await attempt(lead.id);
    await owner(`UPDATE leads SET first_attempt_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 3 DAY) WHERE id = ?`, [lead.id]);
    await next().expect(404);
    expect((await status(lead.id)).status).toBe('expired');
  });

  it('still offers a callback the customer asked for, whatever the limits', async () => {
    const { lead } = await running('Promised', { maxAttempts: 1 });
    await next().expect(200);
    const cb = (await api(admin).get('/dispositions').expect(200)).body.find((d: { code: string }) => d.code === 'callback').id;
    await api(ag).post(`/leads/${lead.id}/disposition`, { dispositionId: cb, nextFollowUpAt: new Date(Date.now() + 3_600_000).toISOString() }).expect(200);
    await owner(`UPDATE callbacks SET scheduled_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 5 MINUTE) WHERE lead_id = ?`, [lead.id]);
    const due = (await next().expect(200)).body;
    expect(due.lead.id).toBe(lead.id);
    expect(due.reason).toMatch(/callback/i);
  });

  it('offers a campaign that needs a skill only to agents who have it', async () => {
    await api(ag).post('/skills', { name: 'Hindi' }).expect(403);
    const skill = (await api(admin).post('/skills', { name: 'Hindi' }).expect(201)).body;
    await api(admin).post('/skills', { name: ' hindi ' }).expect(409);
    const { campaign, lead } = await running('Needs Hindi', { skillId: skill.id });
    expect(campaign.skillId).toBe(skill.id);
    expect((await api(admin).get(`/campaigns/${campaign.id}`).expect(200)).body.skillName).toBe('Hindi');
    await next().expect(404); // this agent does not have the skill
    await api(admin).put(`/skills/${skill.id}/agents`, { ids: [agId, '00000000-0000-4000-8000-000000000000'] }).expect(400);
    expect((await api(admin).put(`/skills/${skill.id}/agents`, { ids: [agId] }).expect(200)).body.agentIds).toEqual([agId]);
    expect((await next().expect(200)).body.lead.id).toBe(lead.id);
    expect((await api(admin).get('/skills').expect(200)).body).toEqual([expect.objectContaining({ id: skill.id, agentIds: [agId] })]);
    // another company sees none of it
    expect((await api(adminB).get('/skills').expect(200)).body).toEqual([]);
    await api(adminB).put(`/skills/${skill.id}/agents`, { ids: [] }).expect(404);
    // removing the skill frees the campaign from it
    await api(admin).delete(`/skills/${skill.id}`).expect(204);
    expect((await api(admin).get(`/campaigns/${campaign.id}`).expect(200)).body.skillId).toBeNull();
  });
});
