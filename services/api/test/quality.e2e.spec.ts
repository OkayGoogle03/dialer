import { bearer, ownerConnection, provision, RUN, startApp, TestApp, token } from './support/harness';

const A = `qa-a-${RUN}`;
const B = `qa-b-${RUN}`;
const PW = 'quality-pass-1234';

describe('Quality scoring of transcribed calls (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let adminB: string;
  let agent: string;
  let other: string;
  let agentId: string;
  let accountId: string;
  let tenantId: string;

  const api = (tok: string) => ({
    get: (p: string) => t.http.get(`/api/v1${p}`).set(bearer(tok)),
    post: (p: string, b: unknown = {}) => t.http.post(`/api/v1${p}`).set(bearer(tok)).send(b as object),
    put: (p: string, b: unknown) => t.http.put(`/api/v1${p}`).set(bearer(tok)).send(b as object),
  });

  /** A finished call of the agent's, with the words said on it saved the way transcription saves them. */
  async function callWith(lines: [string, number, string][], destination: string) {
    const placed = (await api(agent).post('/softphone/calls', { accountId, destination }).expect(201)).body;
    const c = await ownerConnection();
    try {
      let seq = 0;
      for (const [speaker, startMs, text] of lines) {
        await c.query(`INSERT INTO call_transcript_lines (id, tenant_id, call_session_id, speaker, sequence, start_ms, end_ms, text) VALUES (UUID(), ?, ?, ?, ?, ?, ?, ?)`, [tenantId, placed.callId, speaker, seq++, startMs, startMs + 2500, text]);
      }
    } finally { await c.end(); }
    for (const status of ['ringing', 'answered', 'completed']) await t.http.patch(`/api/v1/softphone/calls/${placed.callId}`).set(bearer(agent)).send({ status }).expect(200);
    return placed.callId as string;
  }

  const GOOD: [string, number, string][] = [
    ['agent', 1000, 'Hello, thank you for calling. How may I help you?'], ['customer', 6000, 'I want to know my KYC status.'],
    ['agent', 12000, 'Please give me a moment.'], ['agent', 40000, 'Your KYC is complete. Is there anything else I can help with?'],
    ['customer', 46000, 'No, thank you so much, that was very helpful.'], ['agent', 50000, 'Thank you, have a good day.'],
  ];
  const BAD: [string, number, string][] = [
    ['agent', 1000, 'Yes, what.'], ['customer', 5000, 'My card was blocked and I am very upset, this is the worst service.'],
    ['agent', 10000, 'Whatever, it is not my problem.'], ['customer', 15000, 'I want to make a complaint.'],
  ];

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin@${A}.test`, PW);
    await provision(t.platformDb, B, `admin@${B}.test`, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    adminB = await token(t.http, B, `admin@${B}.test`, PW);
    tenantId = (await api(admin).get('/auth/me').expect(200)).body.tenant.id;
    agentId = (await api(admin).post('/users', { email: `a1@${A}.test`, displayName: 'Agent One', password: PW, roles: ['agent'] }).expect(201)).body.id;
    await api(admin).post('/users', { email: `a2@${A}.test`, displayName: 'Agent Two', password: PW, roles: ['agent'] }).expect(201);
    agent = await token(t.http, A, `a1@${A}.test`, PW);
    other = await token(t.http, A, `a2@${A}.test`, PW);
    const server = (await api(admin).post('/call-servers', { name: 'PBX', host: '10.0.0.9', port: 8089, sipRealm: 'pbx.example.test' }).expect(201)).body;
    await t.http.put(`/api/v1/call-servers/${server.id}`).set(bearer(admin)).send({ status: 'active' }).expect(200);
    accountId = (await api(admin).post('/softphone-accounts', { userId: agentId, callServerId: server.id, sipId: '3201', password: 'agent-sip-secret-1' }).expect(201)).body.id;
  });

  afterAll(async () => t?.close());

  it('keeps a scorecard the company writes, checks it, and starts empty', async () => {
    expect((await api(admin).get('/quality/criteria').expect(200)).body).toEqual([]);
    await api(agent).get('/quality/criteria').expect(403);
    const says = { name: 'Greets', kind: 'says', phrases: ['hello'], place: 'start', seconds: 30, min: null, max: null, weight: 10 };
    await api(agent).put('/quality/criteria', { criteria: [says] }).expect(403);
    await api(admin).put('/quality/criteria', { criteria: [{ ...says, phrases: [] }] }).expect(400);
    await api(admin).put('/quality/criteria', { criteria: [{ name: 'Share', kind: 'talk_share', phrases: [], place: 'any', seconds: null, min: null, max: null, weight: 5 }] }).expect(400);
    await api(admin).put('/quality/criteria', { criteria: [{ name: 'Share', kind: 'talk_share', phrases: [], place: 'any', seconds: null, min: 80, max: 20, weight: 5 }] }).expect(400);
    await api(admin).put('/quality/criteria', { criteria: [says, says] }).expect(400); // same name twice
    await api(admin).put('/quality/criteria', { criteria: [{ ...says, weight: 0 }] }).expect(400);
    await api(admin).post('/quality/calls/00000000-0000-4000-8000-000000000000/evaluate').expect(400); // no scorecard yet
    await api(admin).post('/quality/score-pending').expect(400); // nor can a batch be scored
    expect((await api(admin).put('/quality/criteria', { criteria: [says] }).expect(200)).body).toEqual([says]);
    await api(admin).post('/quality/criteria/starter').expect(409); // there is one already
    await api(admin).put('/quality/criteria', { criteria: [] }).expect(200);
    const starter = (await api(admin).post('/quality/criteria/starter').expect(200)).body;
    expect(starter.length).toBeGreaterThanOrEqual(6);
    expect((await api(admin).get('/quality/criteria').expect(200)).body.map((c: { name: string }) => c.name)).toEqual(starter.map((c: { name: string }) => c.name));
  });

  let good: string;
  let bad: string;

  it('scores a call, keeps every criterion\'s result, and says what the customer felt', async () => {
    good = await callWith(GOOD, '9555500001');
    bad = await callWith(BAD, '9555500002');
    expect((await api(agent).get(`/quality/calls/${good}`).expect(200)).body).toMatchObject({ callId: good, score: null }); // not scored yet
    const e = (await api(admin).post(`/quality/calls/${good}/evaluate`).expect(200)).body;
    expect(e).toMatchObject({ callId: good, userId: agentId, agentName: 'Agent One', sentiment: 'positive' });
    expect(e.score).toBeGreaterThanOrEqual(80);
    expect(e.results.find((r: { name: string }) => r.name === 'Greets the customer')).toMatchObject({ passed: true });
    const b = (await api(admin).post(`/quality/calls/${bad}/evaluate`).expect(200)).body;
    expect(b.sentiment).toBe('negative');
    expect(b.score).toBeLessThan(e.score);
    expect(b.results.find((r: { name: string }) => r.name === 'Avoids rude or dismissive words')).toMatchObject({ passed: false });
    // scoring again replaces the score; the agent reads their own, not another agent's, and a stranger's call is not found
    await api(admin).post(`/quality/calls/${good}/evaluate`).expect(200);
    expect((await api(agent).get(`/quality/calls/${good}`).expect(200)).body.score).toBe(e.score);
    await api(other).get(`/quality/calls/${good}`).expect(404);
    await api(adminB).get(`/quality/calls/${good}`).expect(404);
    await api(agent).post(`/quality/calls/${good}/evaluate`).expect(403);
  });

  it('keeps an old score as it was when the scorecard changes later', async () => {
    const before = (await api(admin).get(`/quality/calls/${good}`).expect(200)).body;
    await api(admin).put('/quality/criteria', { criteria: [{ name: 'Only this', kind: 'says', phrases: ['zzz'], place: 'any', seconds: null, min: null, max: null, weight: 10 }] }).expect(200);
    const after = (await api(admin).get(`/quality/calls/${good}`).expect(200)).body;
    expect(after.results).toEqual(before.results);
    expect(after.score).toBe(before.score);
    await api(admin).put('/quality/criteria', { criteria: [] }).expect(200);
    await api(admin).post('/quality/criteria/starter').expect(200);
  });

  it('says nothing can be scored for a call with no saved words', async () => {
    const placed = (await api(agent).post('/softphone/calls', { accountId, destination: '9555500003' }).expect(201)).body;
    await api(admin).post(`/quality/calls/${placed.callId}/evaluate`).expect(400);
  });

  it('scores the calls not yet scored, in a batch, and gives an overview', async () => {
    const third = await callWith(GOOD, '9555500004');
    expect((await api(admin).get('/quality/overview').expect(200)).body.pending).toBe(1);
    expect((await api(admin).post('/quality/score-pending').expect(200)).body).toEqual({ scored: 1, remaining: 0 });
    expect((await api(agent).get(`/quality/calls/${third}`).expect(200)).body.score).toBeGreaterThan(0);
    const o = (await api(admin).get('/quality/overview?days=7').expect(200)).body;
    expect(o).toMatchObject({ days: 7, count: 3, pending: 0, sentiment: { positive: 2, neutral: 0, negative: 1 } });
    expect(o.agents).toEqual([expect.objectContaining({ name: 'Agent One', count: 3 })]);
    expect(o.criteria.length).toBeGreaterThan(5);
    expect(o.criteria[0].passRate).toBeLessThanOrEqual(o.criteria[o.criteria.length - 1].passRate); // the weakest first
    expect(o.calls).toHaveLength(3);
    await api(admin).get('/quality/overview?days=0').expect(400);
    await api(admin).get('/quality/overview?days=500').expect(400);
    await api(agent).get('/quality/overview').expect(403);
    // another company sees none of it
    expect((await api(adminB).get('/quality/overview').expect(200)).body).toMatchObject({ count: 0, calls: [], agents: [] });
    expect((await api(adminB).get('/quality/criteria').expect(200)).body).toEqual([]);
  });

  it('scores a call by itself as it ends, only when the company has asked for it', async () => {
    const off = await callWith(GOOD, '9555500010');
    expect((await api(agent).get(`/quality/calls/${off}`).expect(200)).body.score).toBeNull(); // not asked for: nothing happens by itself
    await api(agent).put('/security/settings', { requireTwoStep: false, maskNumbers: false, autoScoreCalls: true }).expect(403);
    await api(admin).put('/security/settings', { requireTwoStep: false, maskNumbers: false, autoScoreCalls: true }).expect(200);
    const on = await callWith(GOOD, '9555500011');
    const e = (await api(agent).get(`/quality/calls/${on}`).expect(200)).body;
    expect(e).toMatchObject({ callId: on, userId: expect.any(String) });
    expect(e.score).toBeGreaterThanOrEqual(80);
    // scored by the system: nobody is named as having scored it
    const c = await ownerConnection();
    try {
      const [rows] = await c.query(`SELECT evaluated_by FROM qa_evaluations WHERE call_session_id = ?`, [on]);
      expect((rows as { evaluated_by: string | null }[])[0].evaluated_by).toBeNull();
      // a call with no words saved is left alone, without breaking the call
      const placed = (await api(agent).post('/softphone/calls', { accountId, destination: '9555500012' }).expect(201)).body;
      for (const status of ['ringing', 'answered', 'completed']) await t.http.patch(`/api/v1/softphone/calls/${placed.callId}`).set(bearer(agent)).send({ status }).expect(200);
      expect((await api(agent).get(`/quality/calls/${placed.callId}`).expect(200)).body.score).toBeNull();
    } finally { await c.end(); }
    await api(admin).put('/security/settings', { requireTwoStep: false, maskNumbers: false, autoScoreCalls: false }).expect(200);
  });

  it('writes scoring and scorecard changes to the audit log', async () => {
    const c = await ownerConnection();
    try {
      const [rows] = await c.query(`SELECT DISTINCT action FROM audit_logs WHERE tenant_id = ? AND action LIKE 'quality.%' ORDER BY action`, [tenantId]);
      expect((rows as { action: string }[]).map((r) => r.action)).toEqual(['quality.batch_scored', 'quality.evaluated', 'quality.scorecard_saved']);
    } finally { await c.end(); }
  });
});
