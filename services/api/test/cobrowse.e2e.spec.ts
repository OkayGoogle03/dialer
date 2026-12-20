import { bearer, provision, RUN, startApp, TestApp, token } from './support/harness';

const A = `co-a-${RUN}`;
const B = `co-b-${RUN}`;
const PW = 'cobrowse-pass-1234';

describe('Co-browsing in web chat (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let adminB: string;
  let ag1: string;
  let ag2: string;

  const api = (tok: string) => ({
    get: (p: string) => t.http.get(`/api/v1${p}`).set(bearer(tok)),
    post: (p: string, b: unknown = {}) => t.http.post(`/api/v1${p}`).set(bearer(tok)).send(b as object),
    put: (p: string, b: unknown) => t.http.put(`/api/v1${p}`).set(bearer(tok)).send(b as object),
  });
  const visitor = {
    config: (c = A) => t.http.get(`/api/v1/public/chat/config?c=${c}`),
    start: (body: Record<string, unknown> = {}) => t.http.post('/api/v1/public/chat/start').send({ c: A, name: 'Rahul', message: 'I need help with my order', ...body }),
    read: (id: string, tok: string | null, after = 0, c = A) => { const r = t.http.get(`/api/v1/public/chat/${id}/messages?c=${c}&after=${after}`); return tok ? r.set('x-chat-token', tok) : r; },
    send: (id: string, tok: string | null, body: string, c = A) => { const r = t.http.post(`/api/v1/public/chat/${id}/messages?c=${c}`).send({ body }); return tok ? r.set('x-chat-token', tok) : r; },
    close: (id: string, tok: string, body: Record<string, unknown> = {}, c = A) => t.http.post(`/api/v1/public/chat/${id}/close?c=${c}`).set('x-chat-token', tok).send(body),
  };
  const settings = (over: Record<string, unknown> = {}) => ({ enabled: true, welcomeMessage: 'Hi there!', offlineMessage: 'We are away.', hoursStart: null, hoursEnd: null, firstReplySeconds: 60, maxChatsPerAgent: 3, ...over });
  const inbox = (tok: string) => api(tok).get('/chat/inbox').expect(200).then((r) => r.body);

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin@${A}.test`, PW);
    await provision(t.platformDb, B, `admin@${B}.test`, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    adminB = await token(t.http, B, `admin@${B}.test`, PW);
    await api(admin).post('/users', { email: `a1@${A}.test`, displayName: 'Agent One', password: PW, roles: ['agent'] }).expect(201);
    await api(admin).post('/users', { email: `a2@${A}.test`, displayName: 'Agent Two', password: PW, roles: ['agent'] }).expect(201);
    ag1 = await token(t.http, A, `a1@${A}.test`, PW);
    ag2 = await token(t.http, A, `a2@${A}.test`, PW);
  });

  afterAll(async () => t?.close());

  it('shows the page only while the visitor agrees, only to the chat\'s own agent', async () => {
    await api(admin).put('/chat/settings', settings()).expect(200);
    await inbox(ag1);
    const s = (await visitor.start().expect(200)).body;
    await inbox(ag1);
    const at = `/chat/sessions/${s.sessionId}/cobrowse`;
    const pub = (p = '') => t.http.post(`/api/v1/public/chat/${s.sessionId}/cobrowse${p}?c=${A}`).set('x-chat-token', s.token);
    const send = (html: string) => pub('/page').field('url', 'https://shop.example/cart?card=123').field('width', '1200').field('height', '800').field('x', '0').field('y', '40').attach('page', Buffer.from(html), 'page.html');
    const look = async (v = 0) => (await api(ag1).get(`${at}?v=${v}`).expect(200)).body;

    expect(await look()).toEqual({ status: 'off' });
    // nothing is taken before the agent asks and the visitor agrees
    await send('<p>early</p>').expect(409);
    await pub().send({ allow: true }).expect(409);
    await api(ag2).post(at).expect(404);
    await api(adminB).post(at).expect(404);
    await api(ag1).post(at).expect(204);
    expect((await visitor.read(s.sessionId, s.token).expect(200)).body.cobrowse).toBe('asked');
    await send('<p>not yet</p>').expect(409);
    await t.http.post(`/api/v1/public/chat/${s.sessionId}/cobrowse?c=${A}`).send({ allow: true }).expect(404);

    await pub().send({ allow: true }).expect(204);
    await send('<p>Your cart</p>').expect(204);
    expect(await look()).toMatchObject({ status: 'on', page: '<p>Your cart</p>', url: 'https://shop.example/cart', width: 1200, height: 800, scrollY: 40, version: 1 });
    expect((await look(1)).page).toBeUndefined();
    await api(ag2).get(at).expect(404);
    await send('x'.repeat(900_002)).expect(413);

    // the visitor stops: the copy is gone
    await pub().send({ allow: false }).expect(204);
    expect(await look()).toEqual({ status: 'off' });
    await send('<p>after</p>').expect(409);

    // ending the chat ends it too
    await api(ag1).post(at).expect(204);
    await pub().send({ allow: true }).expect(204);
    await send('<p>again</p>').expect(204);
    await visitor.close(s.sessionId, s.token).expect(204);
    expect(await look()).toEqual({ status: 'off' });
  });
});
