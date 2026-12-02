import { bearer, ownerConnection, provision, RUN, startApp, TestApp, token } from './support/harness';

const A = `dn-a-${RUN}`;
const B = `dn-b-${RUN}`;
const PW = 'dnc-pass-1234';

describe('Do Not Call, consent and callbacks (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let adminB: string;
  let agent: string;
  let agentId: string;
  let accountId: string;

  const api = (tok: string) => ({
    get: (p: string) => t.http.get(`/api/v1${p}`).set(bearer(tok)),
    post: (p: string, b: unknown = {}) => t.http.post(`/api/v1${p}`).set(bearer(tok)).send(b as object),
    patch: (p: string, b: unknown) => t.http.patch(`/api/v1${p}`).set(bearer(tok)).send(b as object),
    del: (p: string) => t.http.delete(`/api/v1${p}`).set(bearer(tok)),
  });

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin@${A}.test`, PW);
    await provision(t.platformDb, B, `admin@${B}.test`, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    adminB = await token(t.http, B, `admin@${B}.test`, PW);
    const u = await api(admin).post('/users', { email: `ag@${A}.test`, displayName: 'Agent', password: PW, roles: ['agent'] }).expect(201);
    agentId = u.body.id;
    agent = await token(t.http, A, `ag@${A}.test`, PW);
    const server = (await api(admin).post('/call-servers', { name: 'PBX', host: '10.0.0.9', port: 8089, sipRealm: 'pbx.example.test' }).expect(201)).body;
    await t.http.put(`/api/v1/call-servers/${server.id}`).set(bearer(admin)).send({ status: 'active' }).expect(200);
    accountId = (await api(admin).post('/softphone-accounts', { userId: agentId, callServerId: server.id, sipId: '2001', password: 'agent-sip-secret-1' }).expect(201)).body.id;
  });

  afterAll(async () => t?.close());

  it('keeps one Do Not Call row per number, in any way it is typed', async () => {
    const a = await api(admin).post('/dnc', { phone: '98765 43210', reason: 'Asked us to stop' }).expect(201);
    expect(a.body).toMatchObject({ phone: '+919876543210', reason: 'Asked us to stop', source: 'manual' });
    await api(admin).post('/dnc', { phone: '+91-98765-43210' }).expect(409);
    await api(admin).post('/dnc', { phone: 'abc' }).expect(400);
    await api(admin).post('/dnc', { phone: '12' }).expect(400);
    const landline = await api(admin).post('/dnc', { phone: '022 2345 6789' }).expect(201);
    expect(landline.body.phone).toBe('02223456789');
    expect((await api(admin).get('/dnc?q=98765').expect(200)).body.total).toBe(1);
    await api(agent).post('/dnc', { phone: '9123456780' }).expect(403); // agents can read the list but not change it
    await api(agent).get('/dnc').expect(200);
    await api(adminB).get('/dnc').expect(200).then((r) => expect(r.body.total).toBe(0)); // another tenant has its own list
  });

  it('imports a list, skipping repeats, bad rows and numbers already there', async () => {
    const csv = ['Phone,Reason', '9123456780,Complaint', '91234 56781,', '9123456780,again', '9876543210,already listed', 'nope,x'].join('\n');
    const r = await t.http.post('/api/v1/dnc/import').set(bearer(admin)).attach('file', Buffer.from(csv), 'dnc.csv').expect(200);
    expect(r.body).toMatchObject({ total: 5, added: 2, duplicates: 2, invalid: 1 });
    const plain = await t.http.post('/api/v1/dnc/import').set(bearer(admin)).attach('file', Buffer.from('9000000001\n9000000002\n'), 'plain.txt').expect(200);
    expect(plain.body).toMatchObject({ total: 2, added: 2 });
    await t.http.post('/api/v1/dnc/import').set(bearer(admin)).attach('file', Buffer.from('x'), 'x.xlsx').expect(400);
    await t.http.post('/api/v1/dnc/import').set(bearer(agent)).attach('file', Buffer.from('9000000003'), 'a.txt').expect(403);
    const csvOut = await api(admin).get('/dnc/export').expect(200);
    expect(csvOut.headers['content-type']).toContain('text/csv');
    expect(csvOut.text).toContain('+919123456780');
  });

  it('says whether a number may be called', async () => {
    expect((await api(agent).post('/dnc/check', { phone: '9876543210' }).expect(200)).body).toMatchObject({ callable: false, phone: '+919876543210' });
    expect((await api(agent).post('/dnc/check', { phone: '9555500000' }).expect(200)).body).toMatchObject({ callable: true, reasons: [] });
    expect((await api(agent).post('/dnc/check', { phone: '2001' }).expect(200)).body.callable).toBe(true); // an extension is not a customer number
  });

  it('refuses a call to a listed number and keeps a record of the refusal', async () => {
    const res = await api(agent).post('/softphone/calls', { accountId, destination: '98765 43210' }).expect(403);
    expect(res.body.error.message).toContain('Do Not Call');
    const ok = await api(agent).post('/softphone/calls', { accountId, destination: '9555500000' }).expect(201);
    expect(ok.body.dialed).toBe('9555500000');
    await api(agent).post('/softphone/calls', { accountId, destination: '2002' }).expect(201); // an extension is never blocked
    const hist = (await api(admin).get('/dnc/history?phone=9876543210').expect(200)).body.items.map((h: { action: string }) => h.action);
    expect(hist).toEqual(expect.arrayContaining(['added', 'blocked_call']));
  });

  it('frees a number when it is removed, and remembers that it was', async () => {
    const list = (await api(admin).get('/dnc?q=9000000001').expect(200)).body.items;
    await api(admin).del(`/dnc/${list[0].id}`).expect(204);
    await api(admin).del(`/dnc/${list[0].id}`).expect(404);
    expect((await api(agent).post('/dnc/check', { phone: '9000000001' }).expect(200)).body.callable).toBe(true);
    const hist = (await api(admin).get('/dnc/history?phone=9000000001').expect(200)).body.items.map((h: { action: string }) => h.action);
    expect(hist).toEqual(expect.arrayContaining(['added', 'removed']));
    await api(admin).post('/dnc', { phone: '9000000001' }).expect(201); // can be added again
  });

  it('records consent as a ledger and treats a withdrawn calling consent as an opt-out', async () => {
    const phone = '9444400000';
    await api(agent).post('/consents', { phone, type: 'calling', status: 'granted', source: 'web form' }).expect(201);
    expect((await api(agent).post('/dnc/check', { phone }).expect(200)).body.callable).toBe(true);
    const out = await api(agent).post('/consents', { phone, type: 'calling', status: 'withdrawn', source: 'phone call', note: 'said stop' }).expect(201);
    expect(out.body).toMatchObject({ status: 'withdrawn', type: 'calling', recordedByName: 'Agent' });
    expect((await api(agent).post('/dnc/check', { phone }).expect(200)).body.callable).toBe(false);
    const listed = (await api(admin).get('/dnc?q=9444400000').expect(200)).body.items;
    expect(listed[0]).toMatchObject({ source: 'opt_out' });
    const ledger = (await api(admin).get(`/consents?phone=${phone}`).expect(200)).body;
    expect(ledger.total).toBe(2);
    expect(ledger.items.map((c: { status: string }) => c.status)).toEqual(['withdrawn', 'granted']);
    await api(agent).post('/consents', { phone, type: 'fax', status: 'granted', source: 'x' }).expect(400);
    // an SMS opt-out does not stop calls
    await api(agent).post('/consents', { phone: '9444400001', type: 'sms', status: 'withdrawn', source: 'sms reply' }).expect(201);
    expect((await api(agent).post('/dnc/check', { phone: '9444400001' }).expect(200)).body.callable).toBe(true);
  });

  it('writes the Do Not Call entry into the lead history', async () => {
    const lead = (await api(admin).post('/leads', { name: 'Listed Lead', phone: '9333300000' }).expect(201)).body;
    await api(admin).post('/dnc', { phone: '9333300000', reason: 'Customer request' }).expect(201);
    const kinds = (await api(admin).get(`/leads/${lead.id}`).expect(200)).body.history.map((h: { kind: string }) => h.kind);
    expect(kinds).toContain('dnc');
  });

  it('schedules, moves, completes and cancels callbacks, and shows agents only their own', async () => {
    const lead = (await api(admin).post('/leads', { name: 'Callback Lead', phone: '9222200000', assignedUserId: agentId }).expect(201)).body;
    const other = (await api(admin).post('/leads', { name: 'Not Mine', phone: '9222200001' }).expect(201)).body;
    const when = new Date(Date.now() + 3_600_000).toISOString();
    await api(agent).post('/callbacks', { leadId: lead.id, scheduledAt: '2020-01-01T10:00:00Z' }).expect(400);
    await api(agent).post('/callbacks', { leadId: other.id, scheduledAt: when }).expect(404);
    const cb = (await api(agent).post('/callbacks', { leadId: lead.id, scheduledAt: when, note: 'After lunch' }).expect(201)).body;
    expect(cb).toMatchObject({ status: 'pending', leadName: 'Callback Lead', userName: 'Agent', overdue: false, note: 'After lunch' });
    // a new time replaces the old callback of the same lead
    const later = new Date(Date.now() + 7_200_000).toISOString();
    const cb2 = (await api(agent).post('/callbacks', { leadId: lead.id, scheduledAt: later }).expect(201)).body;
    expect((await api(agent).get('/callbacks').expect(200)).body.items.map((c: { id: string }) => c.id)).toEqual([cb2.id]);
    expect((await api(agent).get('/callbacks?status=cancelled').expect(200)).body.items.map((c: { id: string }) => c.id)).toEqual([cb.id]);
    const moved = await api(agent).patch(`/callbacks/${cb2.id}`, { scheduledAt: new Date(Date.now() + 10_800_000).toISOString(), note: 'Evening' }).expect(200);
    expect(moved.body.note).toBe('Evening');
    expect((await api(adminB).get(`/callbacks`).expect(200)).body.total).toBe(0);
    await api(adminB).post(`/callbacks/${cb2.id}/done`).expect(404);
    expect((await api(agent).post(`/callbacks/${cb2.id}/done`).expect(200)).body.status).toBe('done');
    await api(agent).post(`/callbacks/${cb2.id}/done`).expect(400);
    await api(agent).patch(`/callbacks/${cb2.id}`, { note: 'x' }).expect(400);
    expect((await api(admin).get('/callbacks?scope=all&status=all').expect(200)).body.total).toBe(2);
  });

  it('turns a call outcome with a callback time into a callback', async () => {
    const lead = (await api(admin).post('/leads', { name: 'Outcome Lead', phone: '9111100000', assignedUserId: agentId }).expect(201)).body;
    const cbOutcome = (await api(admin).get('/dispositions').expect(200)).body.find((d: { code: string }) => d.code === 'callback');
    const when = new Date(Date.now() + 86_400_000).toISOString();
    await api(agent).post(`/leads/${lead.id}/disposition`, { dispositionId: cbOutcome.id, nextFollowUpAt: when, remarks: 'Busy now' }).expect(200);
    const list = (await api(agent).get('/callbacks').expect(200)).body.items.filter((c: { leadId: string }) => c.leadId === lead.id);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ status: 'pending', note: 'Busy now', scheduledAt: when });
  });

  it('stores nothing across tenants', async () => {
    const oc = await ownerConnection();
    const [rows] = await oc.query('SELECT COUNT(*) AS n FROM dnc_numbers n JOIN tenants t ON t.id = n.tenant_id WHERE t.slug = ?', [B]);
    await oc.end();
    expect((rows as { n: number }[])[0].n).toBe(0);
  });
});
