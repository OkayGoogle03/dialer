import { bearer, nextIp, ownerConnection, provision, RUN, startApp, TestApp, token } from './support/harness';

const A = `cw-a-${RUN}`;
const B = `cw-b-${RUN}`;
const PW = 'chat-web-1234';

describe('Website chat: call requests, help articles, typing and waiting (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let adminB: string;
  let agent: string;

  const api = (tok: string) => ({
    get: (p: string) => t.http.get(`/api/v1${p}`).set(bearer(tok)),
    post: (p: string, b: unknown = {}) => t.http.post(`/api/v1${p}`).set(bearer(tok)).send(b as object),
    put: (p: string, b: unknown) => t.http.put(`/api/v1${p}`).set(bearer(tok)).send(b as object),
  });
  // a new address for every visitor request, so the per-address limits do not get in the way of the test
  const visitor = () => ({
    callMe: (b: Record<string, unknown>) => t.http.post('/api/v1/public/chat/callback').set('X-Forwarded-For', nextIp()).send({ c: A, name: 'Meena', phone: '9876501234', ...b }),
    help: (q: string, c = A) => t.http.get(`/api/v1/public/chat/help?c=${c}&q=${encodeURIComponent(q)}`).set('X-Forwarded-For', nextIp()),
    start: () => t.http.post('/api/v1/public/chat/start').set('X-Forwarded-For', nextIp()).send({ c: A, name: 'Ravi', message: 'Hello' }),
    read: (id: string, tok: string) => t.http.get(`/api/v1/public/chat/${id}/messages?c=${A}&after=0`).set('x-chat-token', tok),
    typing: (id: string, tok: string) => t.http.post(`/api/v1/public/chat/${id}/typing?c=${A}`).set('x-chat-token', tok).set('X-Forwarded-For', nextIp()).send({}),
  });
  const settings = (over: Record<string, unknown> = {}) => ({ enabled: true, welcomeMessage: 'Hi there!', offlineMessage: 'We are away.', hoursStart: null, hoursEnd: null, firstReplySeconds: 60, maxChatsPerAgent: 3, ...over });

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin@${A}.test`, PW);
    await provision(t.platformDb, B, `admin@${B}.test`, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    adminB = await token(t.http, B, `admin@${B}.test`, PW);
    await api(admin).post('/users', { email: `a1@${A}.test`, displayName: 'Agent One', password: PW, roles: ['agent'] }).expect(201);
    agent = await token(t.http, A, `a1@${A}.test`, PW);
    await api(admin).put('/chat/settings', settings()).expect(200);
  });

  afterAll(async () => t?.close());

  it('takes call requests only when the company allows it, and gives each to an agent once', async () => {
    await visitor().callMe({}).expect(404);
    await api(admin).put('/chat/settings', settings({ callbackEnabled: true })).expect(200);
    await visitor().callMe({ phone: '12345678' }).expect(400);
    await visitor().callMe({ at: '2001-01-01T10:00:00.000Z' }).expect(400);
    await visitor().callMe({ note: 'About my order' }).expect(200, { received: true });
    // a second request for the same number changes nothing
    await visitor().callMe({ name: 'Someone else' }).expect(200, { received: true });
    const all = (await api(admin).get('/callbacks?scope=all').expect(200)).body;
    expect(all.total).toBe(1);
    expect(all.items[0]).toMatchObject({ leadName: 'Meena', leadPhone: '+919876501234', note: 'Website: Meena - About my order' });
    expect(all.items[0].userId).toBeTruthy();
    expect((await api(adminB).get('/callbacks?scope=all').expect(200)).body.total).toBe(0);
  });

  it('refuses a number on the Do Not Call list', async () => {
    await api(admin).post('/dnc', { phone: '9876509999' }).expect(201);
    await visitor().callMe({ phone: '9876509999' }).expect(409);
  });

  it('suggests only the articles marked for website visitors', async () => {
    await api(admin).post('/knowledge', { title: 'Delivery time', body: 'Delivery takes three days.', public: true }).expect(201);
    await api(admin).post('/knowledge', { title: 'Delivery discounts for staff', body: 'Internal only.' }).expect(201);
    const found = (await visitor().help('when is my delivery').expect(200)).body;
    expect(found).toEqual([{ title: 'Delivery time', body: 'Delivery takes three days.' }]);
    expect((await visitor().help('zz').expect(200)).body).toEqual([]);
    await visitor().help('delivery', B).expect(404); // the other company has no chat
  });

  it('shows the place in the queue, then who is typing', async () => {
    const s = (await visitor().start().expect(200)).body;
    expect((await visitor().read(s.sessionId, s.token).expect(200)).body.queue).toMatchObject({ position: 1 });
    await api(agent).get('/chat/inbox').expect(200); // takes the waiting chat
    await visitor().typing(s.sessionId, s.token).expect(204);
    expect((await api(agent).get(`/chat/sessions/${s.sessionId}/messages`).expect(200)).body.typing).toBe(true);
    expect((await visitor().read(s.sessionId, s.token).expect(200)).body.typing).toBe(false);
    await api(agent).post(`/chat/sessions/${s.sessionId}/typing`).expect(204);
    expect((await visitor().read(s.sessionId, s.token).expect(200)).body.typing).toBe(true);

    // the agent spoke and the visitor has been quiet for four of the five minutes
    await api(admin).put('/chat/settings', settings({ callbackEnabled: true, idleMinutes: 5 })).expect(200);
    await api(agent).post(`/chat/sessions/${s.sessionId}/messages`, { body: 'Are you there?' }).expect(204);
    expect((await visitor().read(s.sessionId, s.token).expect(200)).body.endsInSeconds).toBeUndefined();
    const db = await ownerConnection();
    try {
      await db.query(`UPDATE chat_sessions SET last_agent_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 4 MINUTE), last_visitor_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 5 MINUTE) WHERE id = ?`, [s.sessionId]);
    } finally { await db.end(); }
    const left = (await visitor().read(s.sessionId, s.token).expect(200)).body.endsInSeconds;
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThanOrEqual(60);
  });
});
