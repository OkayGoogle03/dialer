import { bearer, ownerConnection, provision, RUN, startApp, TestApp, token } from './support/harness';

const A = `ch-a-${RUN}`;
const B = `ch-b-${RUN}`;
const PW = 'chat-pass-1234';

describe('Web chat (TiDB)', () => {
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

  it('is off until an administrator switches it on, and is not found for an unknown company', async () => {
    expect((await visitor.config().expect(200)).body).toEqual({ enabled: false });
    await visitor.start().expect(404);
    await visitor.config('no-such-company').expect(404);
    await api(ag1).put('/chat/settings', settings()).expect(403);
    await api(admin).put('/chat/settings', settings({ hoursStart: '18:00', hoursEnd: '09:00' })).expect(400);
    await api(admin).put('/chat/settings', settings({ hoursStart: '09:00' })).expect(400);
    await api(admin).put('/chat/settings', settings({ maxChatsPerAgent: 0 })).expect(400);
    expect((await api(admin).put('/chat/settings', settings()).expect(200)).body).toMatchObject({ enabled: true, welcomeMessage: 'Hi there!' });
    expect((await api(ag1).get('/chat/settings').expect(200)).body.enabled).toBe(true);
  });

  it('lets a visitor leave a message while nobody is online, and the first agent to look gets it', async () => {
    const cfg = (await visitor.config().expect(200)).body;
    expect(cfg).toMatchObject({ enabled: true, online: false, welcome: 'Hi there!', offlineMessage: 'We are away.' });
    await visitor.start({ message: '' }).expect(400);
    await visitor.start({ name: '' }).expect(400);
    const s = (await visitor.start({ contact: '98765 43210', pageUrl: 'https://shop.example/cart' }).expect(200)).body;
    expect(s).toMatchObject({ online: false });
    expect(s.token.length).toBeGreaterThan(20);
    const first = (await visitor.read(s.sessionId, s.token).expect(200)).body;
    expect(first).toMatchObject({ status: 'waiting', agentName: null, rated: false });
    expect(first.messages.map((m: { sender: string }) => m.sender)).toEqual(['visitor', 'system']);
    expect(first.messages[1].body).toBe('We are away.');

    // the agent opening the inbox is online, and (the only one, with room) is given the waiting chat
    const box = await inbox(ag1);
    expect(box.mine).toEqual([expect.objectContaining({ id: s.sessionId, visitorName: 'Rahul', needsReply: true, pageUrl: 'https://shop.example/cart', preview: expect.stringContaining('I need help') })]);
    expect(box.waiting).toEqual([]);
    expect((await visitor.config().expect(200)).body.online).toBe(true);
    const joined = (await visitor.read(s.sessionId, s.token, first.messages[1].seq).expect(200)).body;
    expect(joined).toMatchObject({ status: 'active', agentName: 'Agent One' });
    expect(joined.messages).toEqual([expect.objectContaining({ sender: 'system', body: 'Agent One joined the chat' })]);
    sess = s;
  });

  let sess: { sessionId: string; token: string };

  it('keeps a chat private to its visitor and its agent', async () => {
    await visitor.read(sess.sessionId, null).expect(404);
    await visitor.read(sess.sessionId, 'not-the-token').expect(404);
    await visitor.send(sess.sessionId, 'not-the-token', 'hi').expect(404);
    await visitor.close(sess.sessionId, 'not-the-token').expect(404);
    await visitor.read(sess.sessionId, sess.token, 0, B).expect(404); // another company's address
    await api(ag2).get(`/chat/sessions/${sess.sessionId}/messages`).expect(404);
    await api(ag2).post(`/chat/sessions/${sess.sessionId}/messages`, { body: 'mine now' }).expect(404);
    await api(ag2).post(`/chat/sessions/${sess.sessionId}/close`).expect(404);
    await api(adminB).get(`/chat/sessions/${sess.sessionId}/messages`).expect(404);
    // a supervisor may read, not write
    expect((await api(admin).get(`/chat/sessions/${sess.sessionId}/messages`).expect(200)).body.visitorName).toBe('Rahul');
    await api(admin).post(`/chat/sessions/${sess.sessionId}/messages`, { body: 'hello' }).expect(404);
  });

  it('carries messages both ways, in Hindi too, and counts the first reply', async () => {
    const thread = await api(ag1).get(`/chat/sessions/${sess.sessionId}/messages`).expect(200);
    expect(thread.body).toMatchObject({ visitorName: 'Rahul', visitorContact: '98765 43210', status: 'active' });
    const last = thread.body.messages[thread.body.messages.length - 1].seq;
    await api(ag1).post(`/chat/sessions/${sess.sessionId}/messages`, { body: 'नमस्ते राहुल, बताइए मैं कैसे मदद करूँ?' }).expect(204);
    await visitor.send(sess.sessionId, sess.token, 'मेरा ऑर्डर नहीं आया').expect(204);
    const seen = (await visitor.read(sess.sessionId, sess.token, last).expect(200)).body;
    expect(seen.messages.map((m: { sender: string; body: string }) => [m.sender, m.body])).toEqual([['agent', 'नमस्ते राहुल, बताइए मैं कैसे मदद करूँ?'], ['visitor', 'मेरा ऑर्डर नहीं आया']]);
    expect(seen.messages.map((m: { seq: number }) => m.seq)).toEqual([last + 1, last + 2]);
    const afterwards = (await api(ag1).get(`/chat/sessions/${sess.sessionId}/messages?after=${last + 2}`).expect(200)).body;
    expect(afterwards.messages).toEqual([]);
    expect((await inbox(ag1)).mine[0]).toMatchObject({ id: sess.sessionId, needsReply: true }); // the visitor spoke last
    await visitor.send(sess.sessionId, sess.token, '   ').expect(400);
    await visitor.send(sess.sessionId, sess.token, 'x'.repeat(2001)).expect(400);
  });

  it('spreads chats over the agents who are online, and never beyond their limit', async () => {
    await inbox(ag2); // the second agent is online with no chats; the first has one
    const one = (await visitor.start({ name: 'Second visitor' }).expect(200)).body;
    const b1 = await inbox(ag1); // not the least busy: nothing is given
    expect(b1.waiting.map((w: { id: string }) => w.id)).toEqual([one.sessionId]);
    expect(b1.mine).toHaveLength(1);
    const b2 = await inbox(ag2); // the one with fewest chats gets it
    expect(b2.mine.map((m: { id: string }) => m.id)).toEqual([one.sessionId]);
    // one chat each; with a limit of one, a further chat waits for someone to close theirs
    await api(admin).put('/chat/settings', settings({ maxChatsPerAgent: 1 })).expect(200);
    const waits = (await visitor.start({ name: 'Third visitor' }).expect(200)).body;
    expect((await inbox(ag1)).waiting).toHaveLength(1);
    expect((await inbox(ag2)).waiting).toHaveLength(1);
    await api(ag1).post(`/chat/sessions/${waits.sessionId}/take`).expect(409);
    await api(admin).put('/chat/settings', settings({ maxChatsPerAgent: 3 })).expect(200);
    // two agents taking the same chat at once: one wins
    const [x, y] = await Promise.all([api(ag1).post(`/chat/sessions/${waits.sessionId}/take`), api(ag2).post(`/chat/sessions/${waits.sessionId}/take`)]);
    expect([x.status, y.status].sort()).toEqual([204, 409]);
    third = waits.sessionId;
    second = one;
  });

  let third: string;
  let second: { sessionId: string; token: string };

  it('ends a chat, lets the visitor rate it once, and refuses more messages', async () => {
    await api(ag1).post(`/chat/sessions/${sess.sessionId}/close`).expect(204);
    await api(ag1).post(`/chat/sessions/${sess.sessionId}/close`).expect(204); // already ended: nothing more
    const ended = (await visitor.read(sess.sessionId, sess.token).expect(200)).body;
    expect(ended).toMatchObject({ status: 'closed', rated: false });
    expect(ended.messages[ended.messages.length - 1].body).toBe('The chat was ended by the agent');
    await visitor.send(sess.sessionId, sess.token, 'one more thing').expect(409);
    await api(ag1).post(`/chat/sessions/${sess.sessionId}/messages`, { body: 'late' }).expect(409);
    await visitor.close(sess.sessionId, sess.token, { rating: 6 }).expect(400);
    await visitor.close(sess.sessionId, sess.token, { rating: 5, comment: 'Quick and kind' }).expect(204);
    await visitor.close(sess.sessionId, sess.token, { rating: 1 }).expect(204); // a second rating changes nothing
    expect((await visitor.read(sess.sessionId, sess.token).expect(200)).body.rated).toBe(true);
    expect((await api(ag1).get(`/chat/sessions/${sess.sessionId}/messages`).expect(200)).body.rating).toBe(5);
    // the visitor can end their own chat too
    await visitor.close(second.sessionId, second.token, { rating: 3 }).expect(204);
    expect((await visitor.read(second.sessionId, second.token).expect(200)).body).toMatchObject({ status: 'closed', rated: true });
  });

  it('closes chats nobody came back to', async () => {
    const c = await ownerConnection();
    try {
      await c.query(`UPDATE chat_sessions SET created_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 7 HOUR) WHERE id = ?`, [third]);
      await c.query(`UPDATE chat_sessions SET last_visitor_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 2 HOUR), last_agent_at = NULL WHERE id = ?`, [third]);
    } finally { await c.end(); }
    await inbox(ag1);
    const all = [...(await inbox(ag1)).mine, ...(await inbox(ag2)).mine].map((m: { id: string }) => m.id);
    expect(all).not.toContain(third);
  });

  it('keeps ready-made replies and shows them to agents', async () => {
    await api(ag1).put('/chat/canned', { items: [] }).expect(403);
    await api(admin).put('/chat/canned', { items: [{ title: 'x', body: 'too short title' }] }).expect(400);
    const saved = (await api(admin).put('/chat/canned', { items: [{ title: 'Greeting', body: 'Thank you for contacting us.' }, { title: 'Wait', body: 'Please give me a minute.' }] }).expect(200)).body;
    expect(saved.map((c: { title: string }) => c.title)).toEqual(['Greeting', 'Wait']);
    expect((await inbox(ag2)).canned.map((c: { body: string }) => c.body)).toEqual(['Thank you for contacting us.', 'Please give me a minute.']);
    expect((await api(ag1).get('/chat/canned').expect(200)).body.map((c: { title: string }) => c.title)).toEqual(['Greeting', 'Wait']);
    expect((await api(adminB).get('/chat/inbox').expect(200)).body.canned).toEqual([]);
  });

  it('works out the figures: chats, replies, target met and ratings', async () => {
    await api(ag1).get('/chat/stats').expect(403);
    await api(admin).get('/chat/stats?days=0').expect(400);
    const st = (await api(admin).get('/chat/stats?days=7').expect(200)).body;
    expect(st).toMatchObject({ days: 7, chats: 3, answered: 3, firstReplySeconds: 60, rated: 2 });
    expect(st.averageRating).toBe(4); // (5 + 3) / 2
    expect(st.slaMetPercent).toBe(100); // the one reply was quick
    expect(st.agents.map((a: { name: string }) => a.name).sort()).toEqual(['Agent One', 'Agent Two']);
    expect((await api(adminB).get('/chat/stats').expect(200)).body).toMatchObject({ chats: 0, agents: [] });
  });
});
