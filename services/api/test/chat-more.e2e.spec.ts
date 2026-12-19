import { bearer, nextIp, ownerConnection, provision, RUN, startApp, TestApp, token } from './support/harness';

const A = `cm-a-${RUN}`;
const B = `cm-b-${RUN}`;
const PW = 'chat-more-1234';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(32, 1)]);

describe('Chat bot, files, passing a late chat back, and website context (TiDB)', () => {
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
  const pub = (c = A) => ({
    start: (body: Record<string, unknown> = {}) => t.http.post('/api/v1/public/chat/start').send({ c, name: 'Rahul', message: 'I need help', ...body }),
    read: (id: string, tok: string, after = 0) => t.http.get(`/api/v1/public/chat/${id}/messages?c=${c}&after=${after}`).set('x-chat-token', tok),
    send: (id: string, tok: string, body: string) => t.http.post(`/api/v1/public/chat/${id}/messages?c=${c}`).set('x-chat-token', tok).send({ body }),
    choose: (id: string, tok: string, nodeId: string) => t.http.post(`/api/v1/public/chat/${id}/choose?c=${c}`).set('x-chat-token', tok).send({ nodeId }),
    agent: (id: string, tok: string) => t.http.post(`/api/v1/public/chat/${id}/agent?c=${c}`).set('x-chat-token', tok).send({}),
    upload: (id: string, tok: string | null, name: string, data: Buffer) => { const r = t.http.post(`/api/v1/public/chat/${id}/files?c=${c}`).set('X-Forwarded-For', nextIp()).attach('file', data, name); return tok ? r.set('x-chat-token', tok) : r; },
    download: (id: string, tok: string, fileId: string) => t.http.get(`/api/v1/public/chat/${id}/files/${fileId}?c=${c}`).set('x-chat-token', tok).buffer(true).parse((res, cb) => { const parts: Buffer[] = []; res.on('data', (d: Buffer) => parts.push(d)); res.on('end', () => cb(null, Buffer.concat(parts))); }),
  });
  const settings = (over: Record<string, unknown> = {}) => ({ enabled: true, welcomeMessage: 'Hi there!', offlineMessage: 'We are away.', hoursStart: null, hoursEnd: null, firstReplySeconds: 60, maxChatsPerAgent: 3, ...over });
  const inbox = (tok: string) => api(tok).get('/chat/inbox').expect(200).then((r) => r.body);
  const bodies = (r: { messages: { sender: string; body: string }[] }) => r.messages.map((m) => [m.sender, m.body]);

  const MENU = [
    { label: 'Opening hours', reply: 'We are open from 9 to 6, Monday to Saturday.', handoff: false, children: [] },
    { label: 'Orders', reply: 'What about your order?', handoff: false, children: [
      { label: 'Track my order', reply: 'Open My Orders and press Track.', handoff: false, children: [] },
      { label: 'Cancel my order', reply: 'An agent will help you cancel.', handoff: true, children: [] },
    ] },
  ];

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
    await api(admin).put('/chat/settings', settings()).expect(200);
  });

  afterAll(async () => t?.close());

  it('keeps what a website tells about the visitor, and shows it only to the agent', async () => {
    const s = (await pub().start({ pageUrl: 'https://shop.example/cart', pageTitle: 'Your cart', referrer: 'https://www.google.com/search', language: 'hi-IN', context: { plan: 'gold', 'bad key': 'x', cart: 3 } }).expect(200)).body;
    await inbox(ag1);
    const seen = (await api(ag1).get(`/chat/sessions/${s.sessionId}/messages`).expect(200)).body;
    expect(seen).toMatchObject({ pageTitle: 'Your cart', referrer: 'https://www.google.com/search', language: 'hi-IN', context: { plan: 'gold' }, escalated: false });
    await pub().start({ context: 'not an object' }).expect(400);
    const visitorView = (await pub().read(s.sessionId, s.token).expect(200)).body;
    expect(visitorView.context).toBeUndefined();
    await api(ag1).post(`/chat/sessions/${s.sessionId}/close`).expect(204);
  });

  it('keeps the bot off until it has options, and keeps the menu to its own company', async () => {
    await api(admin).put('/chat/settings', settings({ botEnabled: true })).expect(400);
    await api(ag1).put('/chat/bot', { items: MENU }).expect(403);
    await api(ag1).get('/chat/bot').expect(403);
    await api(admin).put('/chat/bot', { items: [{ ...MENU[0], label: ' ' }] }).expect(400);
    await api(admin).put('/chat/bot', { items: [MENU[0], { ...MENU[0], label: 'opening HOURS' }] }).expect(400); // the same name twice
    await api(admin).put('/chat/bot', { items: [{ ...MENU[1], handoff: true }] }).expect(400); // a hand-over with options below
    const deep = { label: 'one', reply: 'r', handoff: false, children: [{ label: 'two', reply: 'r', handoff: false, children: [{ label: 'three', reply: 'r', handoff: false, children: [{ label: 'four', reply: 'r', handoff: false, children: [] }] }] }] };
    await api(admin).put('/chat/bot', { items: [deep] }).expect(400);
    const saved = (await api(admin).put('/chat/bot', { items: MENU }).expect(200)).body;
    expect(saved).toEqual(MENU);
    expect((await api(adminB).get('/chat/bot').expect(200)).body).toEqual([]);
    expect((await api(admin).put('/chat/settings', settings({ botEnabled: true })).expect(200)).body).toMatchObject({ botEnabled: true, escalateSeconds: 0 });
  });

  it('answers a visitor from its menu and passes the chat to an agent only when asked', async () => {
    await inbox(ag1);
    const s = (await pub().start({ message: 'hello' }).expect(200)).body;
    let thread = (await pub().read(s.sessionId, s.token).expect(200)).body;
    expect(thread.status).toBe('bot');
    expect(thread.options.map((o: { label: string }) => o.label)).toEqual(['Opening hours', 'Orders']);
    expect(bodies(thread)[1][0]).toBe('bot');
    expect((await inbox(ag1)).waiting).toEqual([]); // the agents do not see a chat the bot is still answering
    expect((await inbox(ag1)).mine).toEqual([]);

    const orders = thread.options.find((o: { label: string }) => o.label === 'Orders').id;
    await pub().choose(s.sessionId, s.token, orders).expect(204);
    thread = (await pub().read(s.sessionId, s.token).expect(200)).body;
    expect(thread.options.map((o: { label: string }) => o.label)).toEqual(['Track my order', 'Cancel my order']);
    await pub().choose(s.sessionId, s.token, orders).expect(404); // not an option here any more

    await pub().send(s.sessionId, s.token, 'where can I track the order').expect(204); // typed words find the option
    thread = (await pub().read(s.sessionId, s.token).expect(200)).body;
    expect(thread.messages[thread.messages.length - 1]).toMatchObject({ sender: 'bot', body: 'Open My Orders and press Track.' });
    expect(thread.options.map((o: { label: string }) => o.label)).toEqual(['Opening hours', 'Orders']); // an answer with nothing below goes back to the main menu

    await pub().send(s.sessionId, s.token, 'blah blah').expect(204);
    thread = (await pub().read(s.sessionId, s.token).expect(200)).body;
    expect(thread.messages[thread.messages.length - 1].body).toMatch(/did not understand/);
    await pub().upload(s.sessionId, s.token, 'a.png', PNG).expect(409); // files wait for a person

    await pub().send(s.sessionId, s.token, 'agent').expect(204);
    thread = (await pub().read(s.sessionId, s.token).expect(200)).body;
    expect(thread.status).toBe('waiting');
    expect(thread.options).toBeUndefined();
    expect(thread.messages.some((m: { sender: string; body: string }) => m.sender === 'system' && /connected to an agent/.test(m.body))).toBe(true);
    expect((await inbox(ag1)).mine.map((m: { id: string }) => m.id)).toEqual([s.sessionId]); // the one agent online is given it
    await api(ag1).post(`/chat/sessions/${s.sessionId}/close`).expect(204);

    // an option that hands over
    const s2 = (await pub().start({ message: 'orders' }).expect(200)).body;
    const t2 = (await pub().read(s2.sessionId, s2.token).expect(200)).body;
    expect(t2.options.map((o: { label: string }) => o.label)).toEqual(['Track my order', 'Cancel my order']); // the first words already chose "Orders"
    await pub().choose(s2.sessionId, s2.token, t2.options[1].id).expect(204);
    expect((await pub().read(s2.sessionId, s2.token).expect(200)).body.status).toBe('waiting');
    await inbox(ag1);
    await pub().agent(s2.sessionId, s2.token).expect(204); // asking again once handed over changes nothing
    await api(ag1).post(`/chat/sessions/${s2.sessionId}/close`).expect(204);
  });

  it('sends files both ways, only the kinds allowed, and only as downloads', async () => {
    await api(admin).put('/chat/settings', settings({ botEnabled: false })).expect(200);
    await inbox(ag1);
    const s = (await pub().start().expect(200)).body;
    const id = s.sessionId;
    await inbox(ag1); // the agent is given it
    await pub().upload(id, null, 'a.png', PNG).expect(404);
    await pub().upload(id, 'wrong-token', 'a.png', PNG).expect(404);
    await pub().upload(id, s.token, 'virus.exe', Buffer.from('MZ-not-allowed')).expect(400);
    await pub().upload(id, s.token, 'page.html', Buffer.from('<script>alert(1)</script>')).expect(400);
    await pub().upload(id, s.token, 'fake.png', Buffer.from('<script>alert(1)</script>')).expect(400);
    await pub().upload(id, s.token, 'big.txt', Buffer.alloc(1_600_000, 65)).expect(res413or400);
    await pub().upload(id, s.token, '../../etc/photo.PNG', PNG).expect(204);

    const thread = (await api(ag1).get(`/chat/sessions/${id}/messages`).expect(200)).body;
    const fileMsg = thread.messages.find((m: { file?: unknown }) => m.file);
    expect(fileMsg).toMatchObject({ sender: 'visitor', body: 'photo.PNG', file: { name: 'photo.PNG', size: PNG.length } });
    const got = await api(ag1).get(`/chat/sessions/${id}/files/${fileMsg.file.id}`).expect(200).buffer(true).parse((res, cb) => { const p: Buffer[] = []; res.on('data', (d: Buffer) => p.push(d)); res.on('end', () => cb(null, Buffer.concat(p))); });
    expect((got.body as Buffer).equals(PNG)).toBe(true);
    expect(got.headers['content-type']).toBe('application/octet-stream');
    expect(got.headers['content-disposition']).toMatch(/^attachment; filename\*=UTF-8''photo\.PNG$/);
    expect(got.headers['x-content-type-options']).toBe('nosniff');

    await api(ag2).get(`/chat/sessions/${id}/files/${fileMsg.file.id}`).expect(404); // another agent's chat
    await api(adminB).get(`/chat/sessions/${id}/files/${fileMsg.file.id}`).expect(404);
    await pub(B).download(id, s.token, fileMsg.file.id).expect(404);

    await t.http.post(`/api/v1/chat/sessions/${id}/files`).set(bearer(ag1)).attach('file', Buffer.from('invoice, 100\n'), 'देखो.csv').expect(204);
    const visitorView = (await pub().read(id, s.token).expect(200)).body;
    const agentFile = visitorView.messages.find((m: { sender: string; file?: unknown }) => m.sender === 'agent' && m.file);
    expect(agentFile.file.name).toBe('देखो.csv');
    expect((await pub().download(id, s.token, agentFile.file.id).expect(200)).body.toString()).toBe('invoice, 100\n');

    for (let i = 0; i < 8; i += 1) await pub().upload(id, s.token, `n${i}.txt`, Buffer.from(`note ${i}`)).expect(204);
    await pub().upload(id, s.token, 'one-too-many.txt', Buffer.from('x')).expect(409);

    await api(ag1).post(`/chat/sessions/${id}/close`).expect(204);
    await pub().upload(id, s.token, 'late.txt', Buffer.from('x')).expect(409);
  });

  it('passes a chat nobody answered back to the queue, once, and not to the same agent', async () => {
    await api(admin).put('/chat/settings', settings({ escalateSeconds: 5 })).expect(400);
    await api(admin).put('/chat/settings', settings({ escalateSeconds: 30 })).expect(200);
    await inbox(ag1);
    const s = (await pub().start({ name: 'Slow reply' }).expect(200)).body;
    expect((await inbox(ag1)).mine.map((m: { id: string }) => m.id)).toEqual([s.sessionId]);

    // thirty seconds without a reply: move the moment the chat was taken back, as a wait would
    const owner = await ownerConnection();
    try {
      await owner.query(`UPDATE chat_sessions SET assigned_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 60 SECOND) WHERE id = ?`, [s.sessionId]);
      const first = await inbox(ag1); // asking is what moves it; this agent is not given it back
      expect(first.mine).toEqual([]);
      expect(first.waiting).toEqual([expect.objectContaining({ id: s.sessionId, escalated: true })]);
      const other = await inbox(ag2); // the other agent is now online with no chats, so gets it
      expect(other.mine.map((m: { id: string }) => m.id)).toEqual([s.sessionId]);
      const thread = (await pub().read(s.sessionId, s.token).expect(200)).body;
      expect(thread.messages.filter((m: { body: string }) => /passed back to the queue/.test(m.body))).toHaveLength(1);
      expect((await api(admin).get('/chat/stats?days=1').expect(200)).body).toMatchObject({ escalated: 1, escalateSeconds: 30 });
      // answered by the second agent: no second pass-back even after more waiting
      await owner.query(`UPDATE chat_sessions SET assigned_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 600 SECOND) WHERE id = ?`, [s.sessionId]);
      await inbox(ag2);
      expect((await inbox(ag2)).mine).toHaveLength(1);
      await api(ag2).post(`/chat/sessions/${s.sessionId}/close`).expect(204);
    } finally { await owner.end(); }
  });
});

/** A file over the limit is refused by the upload step (413) or by the check after it (400). */
const res413or400 = (res: { status: number }) => { if (res.status !== 413 && res.status !== 400) throw new Error(`expected 413 or 400, got ${res.status}`); };
