import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { bearer, ensurePlatformAdmin, ownerConnection, provision, RUN, startApp, TestApp, token } from './support/harness';

const A = `tr-a-${RUN}`;
const B = `tr-b-${RUN}`;
const PW = 'transcribe-pass-1234';
const KEY = 'dg-test-account-key';

describe('Live transcription tokens (TiDB)', () => {
  let t: TestApp;
  let fake: http.Server;
  let platform: string;
  let admin: string;
  let adminB: string;
  let agent: string;
  let agent2: string;
  let tenantA: string;
  let tenantB: string;
  let accountId: string;
  let refuse = false;
  const grants: { auth: string; body: string }[] = [];

  const api = (tok: string) => ({
    get: (p: string) => t.http.get(`/api/v1${p}`).set(bearer(tok)),
    post: (p: string, b: unknown = {}) => t.http.post(`/api/v1${p}`).set(bearer(tok)).send(b as object),
    put: (p: string, b: unknown) => t.http.put(`/api/v1${p}`).set(bearer(tok)).send(b as object),
    patch: (p: string, b: unknown) => t.http.patch(`/api/v1${p}`).set(bearer(tok)).send(b as object),
    del: (p: string) => t.http.delete(`/api/v1${p}`).set(bearer(tok)),
  });
  const place = async (destination: string) => (await api(agent).post('/softphone/calls', { accountId, destination }).expect(201)).body.callId as string;
  const move = (callId: string, status: string) => api(agent).patch(`/softphone/calls/${callId}`, { status }).expect(200);
  const answered = async (destination: string) => { const id = await place(destination); await move(id, 'ringing'); await move(id, 'answered'); return id; };
  const ask = (tok: string, callId: string, sampleRate = 16000) => api(tok).post('/transcription/token', { callId, sampleRate });

  beforeAll(async () => {
    // a stand-in for Deepgram's token endpoint
    fake = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        grants.push({ auth: String(req.headers.authorization), body: Buffer.concat(chunks).toString() });
        res.statusCode = refuse ? 401 : 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(refuse ? JSON.stringify({ err_msg: 'bad key for account 123' }) : JSON.stringify({ access_token: 'short-lived-token', expires_in: 60 }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    process.env.DEEPGRAM_API_KEY = KEY;
    process.env.DEEPGRAM_API_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    t = await startApp();
    tenantA = (await provision(t.platformDb, A, `admin@${A}.test`, PW)).tenantId;
    tenantB = (await provision(t.platformDb, B, `admin@${B}.test`, PW)).tenantId;
    const pa = await ensurePlatformAdmin(t.platformDb, PW);
    platform = await token(t.http, pa.slug, pa.email, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    adminB = await token(t.http, B, `admin@${B}.test`, PW);
    const u1 = (await api(admin).post('/users', { email: `a1@${A}.test`, displayName: 'Agent One', password: PW, roles: ['agent'] }).expect(201)).body;
    await api(admin).post('/users', { email: `a2@${A}.test`, displayName: 'Agent Two', password: PW, roles: ['agent'] }).expect(201);
    agent = await token(t.http, A, `a1@${A}.test`, PW);
    agent2 = await token(t.http, A, `a2@${A}.test`, PW);
    const server = (await api(admin).post('/call-servers', { name: 'PBX', host: '10.0.0.6', port: 8089, sipRealm: 'pbx.example.test' }).expect(201)).body;
    await api(admin).put(`/call-servers/${server.id}`, { status: 'active' }).expect(200);
    accountId = (await api(admin).post('/softphone-accounts', { userId: u1.id, callServerId: server.id, sipId: '5001', password: 'agent-sip-secret-1' }).expect(201)).body.id;
  });

  afterAll(async () => {
    delete process.env.DEEPGRAM_API_KEY;
    delete process.env.DEEPGRAM_API_URL;
    await t?.close();
    await new Promise((r) => fake.close(r));
  });

  it('is off for every company until the platform admin switches it on', async () => {
    expect((await api(agent).get('/transcription/status').expect(200)).body).toEqual({ enabled: false, ready: true });
    const id = await answered('9555511111');
    await ask(agent, id).expect(403);
    await move(id, 'completed');
    // a company cannot switch it on for itself, not even its administrator
    await api(admin).put(`/platform/tenants/${tenantA}/transcription`, { enabled: true, languages: ['en'] }).expect(403);
    await api(admin).get(`/platform/tenants/${tenantA}/transcription`).expect(403);
    // and the API's database user cannot write the setting at all
    await expect(t.db.withTenant(tenantA, (tx) => tx.execute(`INSERT INTO transcription_settings (tenant_id, enabled) VALUES (:tenantId, 1)`))).rejects.toThrow(/denied/i);

    await api(platform).put(`/platform/tenants/${tenantA}/transcription`, { enabled: true, languages: ['en', 'xx'] }).expect(400);
    await api(platform).put(`/platform/tenants/${tenantA}/transcription`, { enabled: true, languages: [] }).expect(400);
    const set = await api(platform).put(`/platform/tenants/${tenantA}/transcription`, { enabled: true, languages: ['en', 'hi'] }).expect(200);
    expect(set.body).toEqual({ enabled: true, languages: ['en', 'hi'], ready: true });
    expect((await api(agent).get('/transcription/status').expect(200)).body.enabled).toBe(true);
    // the other company is unchanged
    expect((await api(adminB).get('/transcription/status').expect(200)).body.enabled).toBe(false);
  });

  it('gives a short-lived token for the agent\'s own answered call, never the account key, and audits it', async () => {
    const id = await place('9555522222');
    await ask(agent, id).expect(409); // not answered yet
    await move(id, 'ringing');
    await move(id, 'answered');
    const before = grants.length;
    const res = await ask(agent, id).expect(200);
    expect(res.body).toMatchObject({ provider: 'deepgram', expiresIn: 60, sampleRate: 16000, protocols: ['bearer', 'short-lived-token'] });
    expect(res.body.url).toContain('language=hi');
    expect(res.body.url).toContain('mip_opt_out=true');
    expect(JSON.stringify(res.body)).not.toContain(KEY);
    expect(grants.slice(before)).toEqual([{ auth: `Token ${KEY}`, body: JSON.stringify({ ttl_seconds: 60 }) }]);
    await ask(agent, id, 44100).expect(400);

    const oc = await ownerConnection();
    const [rows] = await oc.query(`SELECT metadata FROM audit_logs WHERE tenant_id = ? AND action = 'transcription.token_issued' AND entity_id = ?`, [tenantA, id]);
    expect((rows as unknown[]).length).toBe(1);
    await oc.end();
    await move(id, 'completed');
    await ask(agent, id).expect(409); // the call is over
  });

  it('refuses a call that is not the caller\'s own, in the same company or another', async () => {
    const id = await answered('9555533333');
    await ask(agent2, id).expect(404);
    await ask(admin, id).expect(404); // not even the administrator speaks for an agent
    await api(platform).put(`/platform/tenants/${tenantB}/transcription`, { enabled: true, languages: ['en'] }).expect(200);
    await ask(adminB, id).expect(404);
    await move(id, 'completed');
  });

  it('stops when the customer has refused transcription, and only then', async () => {
    await api(agent).post('/consents', { phone: '9555544444', type: 'calling', status: 'granted', source: 'web form' }).expect(201);
    const id = await answered('9555544444');
    await ask(agent, id).expect(200);
    await api(agent).post('/consents', { phone: '9555544444', type: 'recording', status: 'withdrawn', source: 'said no on the call' }).expect(201);
    const res = await ask(agent, id).expect(403);
    expect(res.body.error.message).toContain('refused');
    // refusing transcription is not an opt-out from calls
    expect((await api(agent).post('/dnc/check', { phone: '9555544444' }).expect(200)).body.callable).toBe(true);
    await move(id, 'completed');
  });

  it('limits restarts on one call, and reports a provider failure without its details', async () => {
    const id = await answered('9555555555');
    refuse = true;
    const failed = await ask(agent, id).expect(503);
    expect(failed.body.error.message).toBe('The speech-to-text service refused the request (HTTP 401)');
    expect(JSON.stringify(failed.body)).not.toContain('account 123');
    refuse = false;
    const oc = await ownerConnection();
    for (let i = 0; i < 40; i++) await oc.query(`INSERT INTO audit_logs (id, tenant_id, action, entity_type, entity_id) VALUES (UUID(), ?, 'transcription.token_issued', 'call_session', ?)`, [tenantA, id]);
    await oc.end();
    await ask(agent, id).expect(429);
    await move(id, 'completed');
  });

  it('saves lines once, with numbers hidden, and shows them only to the agent and permitted readers', async () => {
    const id = await answered('9555577777');
    const lines = [
      { speaker: 'agent', sequence: 1, startMs: 0, endMs: 900, text: 'आपका ओटीपी ४८२९१३ है' },
      { speaker: 'customer', sequence: 2, startMs: 1000, endMs: 2500, text: 'My card is 4111 1111 1111 1111' },
    ];
    expect((await api(agent).post(`/transcription/calls/${id}/lines`, { lines }).expect(200)).body).toEqual({ saved: 2, alerts: [] });
    // the same batch again (a retry) adds nothing
    expect((await api(agent).post(`/transcription/calls/${id}/lines`, { lines }).expect(200)).body).toEqual({ saved: 0, alerts: [] });
    await move(id, 'completed');
    // the last batch arrives just after the call ends
    await api(agent).post(`/transcription/calls/${id}/lines`, { lines: [{ speaker: 'agent', sequence: 3, startMs: 3000, endMs: 3500, text: 'Thank you' }] }).expect(200);

    const mine = (await api(agent).get(`/transcription/calls/${id}/lines`).expect(200)).body.lines;
    expect(mine.map((l: { text: string }) => l.text)).toEqual(['आपका ओटीपी •••••• है', 'My card is •••• •••• •••• ••••', 'Thank you']);
    expect((await api(admin).get(`/transcription/calls/${id}/lines`).expect(200)).body.lines).toHaveLength(3); // tenant admin reads all
    await api(agent2).get(`/transcription/calls/${id}/lines`).expect(404); // another agent
    await api(adminB).get(`/transcription/calls/${id}/lines`).expect(404); // another company
    await api(agent2).post(`/transcription/calls/${id}/lines`, { lines }).expect(404);
    await api(admin).post(`/transcription/calls/${id}/lines`, { lines }).expect(404); // nobody writes for an agent
    await api(agent).post(`/transcription/calls/${id}/lines`, { lines: [{ speaker: 'robot', sequence: 1, startMs: 0, endMs: 1, text: 'x' }] }).expect(400);
    await api(agent).post(`/transcription/calls/${id}/lines`, { lines: [] }).expect(400);

    const oc = await ownerConnection();
    const [rows] = await oc.query(`SELECT action, COUNT(*) AS n FROM audit_logs WHERE tenant_id = ? AND entity_id = ? AND action = 'transcript.read' GROUP BY action`, [tenantA, id]);
    await oc.end();
    expect(Number((rows as { n: number }[])[0].n)).toBe(2);
  });

  it('shows the saved text on the other person\'s record of the same call, with the speakers the right way round', async () => {
    const a2 = (await api(admin).get('/users?limit=50').expect(200)).body.items.find((u: { email: string }) => u.email === `a2@${A}.test`);
    const server = (await api(admin).get('/call-servers').expect(200)).body.items[0];
    const acct2 = (await api(admin).post('/softphone-accounts', { userId: a2.id, callServerId: server.id, sipId: '5002', password: 'agent-sip-secret-2' }).expect(201)).body;
    const dialled = await answered('5002');
    const received = (await api(agent2).post('/softphone/calls/incoming', { accountId: acct2.id, from: '5001' }).expect(201)).body.callId as string;
    await api(agent).post(`/transcription/calls/${dialled}/lines`, { lines: [{ speaker: 'agent', sequence: 1, startMs: 0, endMs: 400, text: 'me' }, { speaker: 'customer', sequence: 2, startMs: 500, endMs: 900, text: 'them' }] }).expect(200);
    const other = (await api(agent2).get(`/transcription/calls/${received}/lines`).expect(200)).body.lines;
    expect(other.map((l: { speaker: string; text: string }) => [l.speaker, l.text])).toEqual([['customer', 'me'], ['agent', 'them']]);
    // once the other device has saved its own text too, both records show one transcript, each person from their own microphone
    await api(agent2).patch(`/softphone/calls/${received}`, { status: 'answered' }).expect(200);
    await api(agent2).post(`/transcription/calls/${received}/lines`, { lines: [{ speaker: 'agent', sequence: 1, startMs: 600, endMs: 900, text: 'them, clearly' }, { speaker: 'customer', sequence: 2, startMs: 100, endMs: 400, text: 'me, heard' }] }).expect(200);
    const both = async (who: string, id: string) => (await api(who).get(`/transcription/calls/${id}/lines`).expect(200)).body.lines.map((l: { speaker: string; text: string }) => [l.speaker, l.text]);
    expect(await both(agent, dialled)).toEqual([['agent', 'me'], ['customer', 'them, clearly']]);
    expect(await both(agent2, received)).toEqual([['customer', 'me'], ['agent', 'them, clearly']]);
    await move(dialled, 'completed');
  });

  it('removes what was saved when the customer refuses, and takes nothing more', async () => {
    const id = await answered('9555588888');
    const line = { speaker: 'customer', sequence: 1, startMs: 0, endMs: 500, text: 'hello' };
    await api(agent).post(`/transcription/calls/${id}/lines`, { lines: [line] }).expect(200);
    await api(agent).post('/consents', { phone: '9555588888', type: 'recording', status: 'withdrawn', source: 'said no' }).expect(201);
    await api(agent2).del(`/transcription/calls/${id}/lines`).expect(404);
    await api(agent).del(`/transcription/calls/${id}/lines`).expect(204);
    await api(agent).post(`/transcription/calls/${id}/lines`, { lines: [{ ...line, sequence: 2 }] }).expect(403);
    expect((await api(agent).get(`/transcription/calls/${id}/lines`).expect(200)).body.lines).toEqual([]);
    await move(id, 'completed');
  });

  it('flags phrases, measures the talk, and shows calls in progress to permitted readers only', async () => {
    // only an administrator writes the list; a repeat in other capitals is the same phrase
    await api(agent).get('/transcription/phrases').expect(403);
    await api(agent).post('/transcription/phrases', { phrase: 'refund' }).expect(403);
    const refund = (await api(admin).post('/transcription/phrases', { phrase: '  Money   Refund ' }).expect(201)).body;
    expect(refund.phrase).toBe('Money Refund');
    await api(admin).post('/transcription/phrases', { phrase: 'money refund' }).expect(409);
    await api(admin).post('/transcription/phrases', { phrase: 'शिकायत', category: 'request' }).expect(201);
    await api(admin).post('/transcription/phrases', { phrase: 'PIN', category: 'purple' }).expect(400);
    expect(refund.category).toBe('risk');
    const flags = [{ phrase: 'Money Refund', category: 'risk' }, { phrase: 'शिकायत', category: 'request' }];
    await api(adminB).del(`/transcription/phrases/${refund.id}`).expect(404);
    expect((await api(adminB).get('/transcription/phrases').expect(200)).body).toEqual([]);

    const id = await answered('9555599999');
    const lines = [
      { speaker: 'agent', sequence: 1, startMs: 0, endMs: 4000, text: 'how can I help' },
      { speaker: 'customer', sequence: 2, startMs: 3000, endMs: 6000, text: 'I want my money refund, मेरी शिकायत है' },
      { speaker: 'agent', sequence: 3, startMs: 10_000, endMs: 11_000, text: 'sure' },
    ];
    const saved = (await api(agent).post(`/transcription/calls/${id}/lines`, { lines }).expect(200)).body;
    expect([saved.saved, saved.alerts.sort()]).toEqual([3, ['Money Refund', 'शिकायत'].sort()]);
    expect((await api(agent).post(`/transcription/calls/${id}/lines`, { lines }).expect(200)).body).toEqual({ saved: 0, alerts: [] });

    const view = (await api(agent).get(`/transcription/calls/${id}/lines`).expect(200)).body;
    expect(view.measures).toEqual({ agentTalkMs: 5000, customerTalkMs: 3000, silenceCount: 1, silenceMs: 4000, overlapCount: 1, overlapMs: 1000 });
    expect(view.alerts.map((a: { speaker: string; startMs: number }) => [a.speaker, a.startMs])).toEqual([['customer', 3000], ['customer', 3000]]);
    const history = (await api(agent).get('/call-history').expect(200)).body.items;
    expect(history.find((c: { id: string }) => c.id === id).alerts).toEqual(flags);
    expect((await api(agent).get(`/call-history/${id}`).expect(200)).body).toMatchObject({ id, alerts: flags });
    await api(agent2).get(`/call-history/${id}`).expect(404);
    await api(adminB).get(`/call-history/${id}`).expect(404);

    await api(agent).get('/transcription/live').expect(403);
    await api(agent).get(`/transcription/live/${id}`).expect(403);
    const live = (await api(admin).get('/transcription/live').expect(200)).body;
    const mine = live.calls.find((c: { callId: string }) => c.callId === id);
    expect(mine).toMatchObject({ agentName: 'Agent One', direction: 'dialled', measures: view.measures });
    expect(mine.phrases).toEqual(expect.arrayContaining(flags));
    expect(mine.phrases).toHaveLength(2);
    expect((await api(adminB).get('/transcription/live').expect(200)).body.calls).toEqual([]);
    await api(adminB).get(`/transcription/live/${id}`).expect(404);
    // a screen that keeps asking is written down once, not every two seconds
    for (let i = 0; i < 3; i++) expect((await api(admin).get(`/transcription/live/${id}`).expect(200)).body.lines).toHaveLength(3);
    const oc = await ownerConnection();
    const [rows] = await oc.query(`SELECT COUNT(*) AS n FROM audit_logs a JOIN users u ON u.id = a.actor_user_id WHERE a.tenant_id = ? AND a.entity_id = ? AND a.action = 'transcript.read' AND u.email = ?`, [tenantA, id, `admin@${A}.test`]);
    await oc.end();
    expect(Number((rows as { n: number }[])[0].n)).toBe(1);

    // a removed phrase raises nothing new; what it already raised keeps its words
    await api(admin).del(`/transcription/phrases/${refund.id}`).expect(204);
    expect((await api(agent).post(`/transcription/calls/${id}/lines`, { lines: [{ speaker: 'agent', sequence: 4, startMs: 12_000, endMs: 13_000, text: 'your money refund' }] }).expect(200)).body.alerts).toEqual([]);
    expect((await api(agent).get(`/transcription/calls/${id}/lines`).expect(200)).body.alerts).toHaveLength(2);

    await move(id, 'completed');
    expect((await api(admin).get('/transcription/live').expect(200)).body.calls.find((c: { callId: string }) => c.callId === id)).toBeUndefined();
    await api(agent).del(`/transcription/calls/${id}/lines`).expect(204);
    expect((await api(agent).get(`/transcription/calls/${id}/lines`).expect(200)).body).toEqual({ lines: [], measures: null, alerts: [] });
  });

  it('lets an administrator write suggested replies and every caller read them', async () => {
    const body = { topic: ' Refund ', words: ['refund', 'refund', 'रिफंड'], replies: ['I will check, one moment.', 'मैं चेक करता हूँ'] };
    await api(agent).post('/transcription/replies', body).expect(403);
    await api(admin).post('/transcription/replies', { ...body, replies: [] }).expect(400);
    const made = (await api(admin).post('/transcription/replies', body).expect(201)).body;
    expect(made).toMatchObject({ topic: 'Refund', words: ['refund', 'रिफंड'], replies: body.replies });
    await api(admin).post('/transcription/replies', { ...body, topic: 'REFUND' }).expect(409);
    expect((await api(agent).get('/transcription/replies').expect(200)).body).toEqual([made]);
    // another company neither sees nor touches them
    expect((await api(adminB).get('/transcription/replies').expect(200)).body).toEqual([]);
    await api(adminB).put(`/transcription/replies/${made.id}`, body).expect(404);
    await api(adminB).del(`/transcription/replies/${made.id}`).expect(404);
    await api(agent).put(`/transcription/replies/${made.id}`, body).expect(403);
    const changed = (await api(admin).put(`/transcription/replies/${made.id}`, { topic: 'Refunds', words: [], replies: ['One moment, please.'] }).expect(200)).body;
    expect((await api(agent).get('/transcription/replies').expect(200)).body).toEqual([changed]);
    await api(admin).del(`/transcription/replies/${made.id}`).expect(204);
    expect((await api(agent).get('/transcription/replies').expect(200)).body).toEqual([]);
  });

  it('says so when the server has no key', async () => {
    delete process.env.DEEPGRAM_API_KEY;
    const bare = await startApp();
    try {
      const tok = await token(bare.http, A, `a1@${A}.test`, PW);
      expect((await bare.http.get('/api/v1/transcription/status').set(bearer(tok)).expect(200)).body).toEqual({ enabled: true, ready: false });
      const id = await answered('9555566666');
      await bare.http.post('/api/v1/transcription/token').set(bearer(tok)).send({ callId: id, sampleRate: 8000 }).expect(503);
    } finally {
      process.env.DEEPGRAM_API_KEY = KEY;
      await bare.close();
    }
  });
});
