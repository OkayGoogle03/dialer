import { bearer, provision, RUN, startApp, TestApp, token } from './support/harness';

const A = `sl-a-${RUN}`;
const PW = 'selector-pass-1234';

describe('Channel selector in web chat (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let agent: string;

  const api = (tok: string) => ({
    get: (p: string) => t.http.get(`/api/v1${p}`).set(bearer(tok)),
    post: (p: string, b: unknown = {}) => t.http.post(`/api/v1${p}`).set(bearer(tok)).send(b as object),
    put: (p: string, b: unknown) => t.http.put(`/api/v1${p}`).set(bearer(tok)).send(b as object),
  });
  const config = () => t.http.get(`/api/v1/public/chat/config?c=${A}`).expect(200).then((r) => r.body);
  const settings = (over: Record<string, unknown> = {}) => ({
    enabled: true, welcomeMessage: 'Hi there!', offlineMessage: 'We are away.', hoursStart: null, hoursEnd: null, firstReplySeconds: 60, maxChatsPerAgent: 1,
    escalateSeconds: 0, botEnabled: false, callbackEnabled: true, idleMinutes: 60, ...over,
  });

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin@${A}.test`, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    await api(admin).post('/users', { email: `a1@${A}.test`, displayName: 'Agent One', password: PW, roles: ['agent'] }).expect(201);
    agent = await token(t.http, A, `a1@${A}.test`, PW);
  });
  afterAll(async () => t?.close());

  it('adds nothing to the public settings until a company switches the selector on', async () => {
    await api(admin).put('/chat/settings', settings()).expect(200);
    expect((await config()).selector).toBeUndefined();
  });

  it('offers chat and a call, in the order chosen, and says when nobody is in', async () => {
    await api(admin).put('/chat/settings', settings({ selectorEnabled: true })).expect(200);
    let c = await config();
    expect(c.selector).toEqual({ waitMinutes: null, channels: ['chat', 'call'] });
    await api(admin).put('/chat/settings', settings({ selectorEnabled: true, callFirst: true })).expect(200);
    c = await config();
    expect(c.selector.channels).toEqual(['call', 'chat']);
    // without call requests there is only chat
    await api(admin).put('/chat/settings', settings({ selectorEnabled: true, callbackEnabled: false })).expect(200);
    expect((await config()).selector.channels).toEqual(['chat']);
  });

  it('estimates the wait from the queue and hides chat when it is longer than the company allows', async () => {
    await api(admin).put('/chat/settings', settings({ selectorEnabled: true, hideChatMinutes: 3 })).expect(200);
    await api(agent).get('/chat/inbox').expect(200); // the agent is in
    let c = await config();
    expect(c.selector.waitMinutes).toBe(0); // the one agent has room
    expect(c.selector.channels).toContain('chat');
    // two visitors: one takes the agent's only place, the other waits
    for (const name of ['Rahul', 'Meera']) await t.http.post('/api/v1/public/chat/start').send({ c: A, name, message: 'Hello, I need help' }).expect(200);
    await api(agent).get('/chat/inbox').expect(200);
    c = await config();
    expect(c.selector.waitMinutes).toBeGreaterThan(3);
    expect(c.selector.channels).toEqual(['call']);
  });

  it('refuses to hide chat when there would be no other way to reach the company', async () => {
    const r = await api(admin).put('/chat/settings', settings({ selectorEnabled: true, hideChatMinutes: 3, callbackEnabled: false })).expect(400);
    expect(JSON.stringify(r.body)).toMatch(/call requests/);
  });
});
