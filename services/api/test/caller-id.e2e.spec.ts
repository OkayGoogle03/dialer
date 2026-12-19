import { bearer, nextIp, ownerConnection, provision, RUN, startApp, TestApp, token } from './support/harness';
import { post, put } from './support/fixtures';

const A = `ci-a-${RUN}`;
const B = `ci-b-${RUN}`;
const PW = 'caller-id-pass-12';

describe('Caller ID: sticky and rotating (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let adminB: string;
  let agent: string;
  let accountId: string;

  const api = (tok: string) => ({
    get: (p: string) => t.http.get(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', nextIp()),
    post: (p: string, b: unknown = {}) => t.http.post(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', nextIp()).send(b as object),
    put: (p: string, b: unknown) => t.http.put(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', nextIp()).send(b as object),
    del: (p: string) => t.http.delete(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', nextIp()),
  });
  const dial = async (destination: string) => (await api(agent).post('/softphone/calls', { accountId, destination }).expect(201)).body;

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin@${A}.test`, PW);
    await provision(t.platformDb, B, `admin@${B}.test`, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    adminB = await token(t.http, B, `admin@${B}.test`, PW);
    const agentId = (await post(t.http, admin, '/users', { email: `ag@${A}.test`, displayName: 'Ag', password: 'longenough123', roles: ['agent'] })).id;
    agent = await token(t.http, A, `ag@${A}.test`, 'longenough123');
    const server = await post(t.http, admin, '/call-servers', { name: 'PBX-1', host: '10.0.0.5', port: 8089, sipRealm: 'pbx.example.test' });
    await put(t.http, admin, `/call-servers/${server.id}`, { status: 'active' });
    accountId = (await post(t.http, admin, '/softphone-accounts', { userId: agentId, callServerId: server.id, sipId: '1001', password: 'agent-sip-secret-1' })).id;
  }, 120_000);

  afterAll(async () => t?.close());

  it('is for administrators, and needs a number before it can be turned on', async () => {
    await api(agent).get('/caller-id').expect(403);
    await api(agent).put('/caller-id/mode', { mode: 'sticky' }).expect(403);
    expect((await api(admin).get('/caller-id').expect(200)).body).toEqual({ mode: 'off', numbers: [] });
    await api(admin).put('/caller-id/mode', { mode: 'sticky' }).expect(400);
    await api(admin).put('/caller-id/mode', { mode: 'sometimes' }).expect(400);
    await api(admin).post('/caller-id/numbers', { phone: 'abc' }).expect(400);
  });

  it('adds numbers once each, and keeps companies apart', async () => {
    const r = (await api(admin).post('/caller-id/numbers', { phone: '98 1000 0001', label: 'Sales' }).expect(201)).body;
    expect(r.numbers).toEqual([expect.objectContaining({ phone: '+919810000001', label: 'Sales' })]);
    await api(admin).post('/caller-id/numbers', { phone: '9810000001' }).expect(409);
    await api(admin).post('/caller-id/numbers', { phone: '9810000002' }).expect(201);
    expect((await api(adminB).get('/caller-id').expect(200)).body.numbers).toEqual([]);
    await api(adminB).del(`/caller-id/numbers/${r.numbers[0].id}`).expect(404);
  });

  it('shows no number while it is off, then keeps one customer on one number (and records it) when sticky', async () => {
    const off = await dial('9876543210');
    expect(off.callerId).toBeUndefined();
    expect(off.callerIdUri).toBeUndefined();
    await api(admin).put('/caller-id/mode', { mode: 'sticky' }).expect(200);
    const first = await dial('9876543210');
    expect(['+919810000001', '+919810000002']).toContain(first.callerId);
    expect(first.callerIdUri).toBe(`sip:${first.callerId}@pbx.example.test`);
    for (let i = 0; i < 3; i++) expect((await dial('9876543210')).callerId).toBe(first.callerId);
    const c = await ownerConnection();
    try {
      const [rows] = await c.query(`SELECT JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.callerId')) AS cid FROM call_sessions WHERE id = ?`, [first.callId]);
      expect(rows).toEqual([{ cid: first.callerId }]);
    } finally { await c.end(); }
    // taking that number off the list moves the customer to the one left
    const list = (await api(admin).get('/caller-id').expect(200)).body.numbers as { id: string; phone: string }[];
    await api(admin).del(`/caller-id/numbers/${list.find((n) => n.phone === first.callerId)!.id}`).expect(204);
    const other = list.find((n) => n.phone !== first.callerId)!.phone;
    expect((await dial('9876543210')).callerId).toBe(other);
  });

  it('takes turns when rotating, and goes back to off when the last number is removed', async () => {
    await api(admin).post('/caller-id/numbers', { phone: '9810000003' }).expect(201);
    await api(admin).put('/caller-id/mode', { mode: 'rotate' }).expect(200);
    const seen = [];
    for (let i = 0; i < 4; i++) seen.push((await dial('9876543211')).callerId);
    expect(new Set(seen).size).toBe(2);
    expect(seen[0]).not.toBe(seen[1]);
    expect(seen[0]).toBe(seen[2]);
    for (const n of (await api(admin).get('/caller-id').expect(200)).body.numbers as { id: string }[]) await api(admin).del(`/caller-id/numbers/${n.id}`).expect(204);
    expect((await api(admin).get('/caller-id').expect(200)).body).toEqual({ mode: 'off', numbers: [] });
    expect((await dial('9876543212')).callerId).toBeUndefined();
  });
});
