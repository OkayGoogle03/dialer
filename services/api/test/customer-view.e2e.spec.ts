import { randomUUID } from 'node:crypto';
import { bearer, nextIp, ownerConnection, provision, RUN, startApp, TestApp, token } from './support/harness';

const A = `cv-a-${RUN}`;
const B = `cv-b-${RUN}`;
const PW = 'customer-view-pass-1';

describe('One customer across calls, chats and callbacks (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let agent: string;
  let other: string;
  let adminB: string;
  let tenantA: string;
  let agentId: string;
  let leadId: string;
  let strangerId: string;

  const api = (tok: string) => ({
    get: (p: string) => t.http.get(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', nextIp()),
    post: (p: string, b: unknown = {}) => t.http.post(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', nextIp()).send(b as object),
  });

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin@${A}.test`, PW);
    await provision(t.platformDb, B, `admin@${B}.test`, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    adminB = await token(t.http, B, `admin@${B}.test`, PW);
    tenantA = (await api(admin).get('/auth/me').expect(200)).body.tenant.id;
    agentId = (await api(admin).post('/users', { email: `a1@${A}.test`, displayName: 'Agent One', password: PW, roles: ['agent'] }).expect(201)).body.id;
    await api(admin).post('/users', { email: `a2@${A}.test`, displayName: 'Agent Two', password: PW, roles: ['agent'] }).expect(201);
    agent = await token(t.http, A, `a1@${A}.test`, PW);
    other = await token(t.http, A, `a2@${A}.test`, PW);
    leadId = (await api(admin).post('/leads', { name: 'Asha Rao', phone: '9830000001', email: 'Asha@Example.test', assignedUserId: agentId }).expect(201)).body.id;
    strangerId = (await api(admin).post('/leads', { name: 'Someone Else', phone: '9830000099' }).expect(201)).body.id;
    await api(agent).post(`/leads/${leadId}/numbers`, { phone: '9830000002', label: 'Office' }).expect(201);
  });

  afterAll(async () => t?.close());

  it('says so when nothing has happened yet', async () => {
    const v = (await api(agent).get(`/leads/${leadId}/overview`).expect(200)).body;
    expect(v).toMatchObject({ calls: { total: 0 }, chats: { total: 0 }, callbacks: { pending: 0 }, firstContact: null, lastContact: null });
    // only what was written on the lead so far; none of it counts as contact with the customer
    expect([...new Set(v.recent.map((i: { kind: string }) => i.kind))]).toEqual(['history']);
  });

  it('adds up calls on any number, chats by number or e-mail, and callbacks, and keeps strangers out', async () => {
    const c = await ownerConnection();
    const call = async (dir: 'inbound' | 'outbound', from: string, to: string, talkSec: number | null, minutesAgo: number) => {
      const answered = talkSec !== null;
      await c.query(
        `INSERT INTO call_sessions (id, tenant_id, direction, status, from_number, to_number, user_id, started_at, answered_at, ended_at)
         VALUES (?, ?, ?, 'completed', ?, ?, ?, UTC_TIMESTAMP(3) - INTERVAL ? MINUTE, ${answered ? 'UTC_TIMESTAMP(3) - INTERVAL ? MINUTE' : 'NULL'}, UTC_TIMESTAMP(3) - INTERVAL ? MINUTE)`,
        answered ? [randomUUID(), tenantA, dir, from, to, agentId, minutesAgo, minutesAgo - 0, minutesAgo - Math.ceil(talkSec! / 60)] : [randomUUID(), tenantA, dir, from, to, agentId, minutesAgo, minutesAgo - 1]);
    };
    const chat = async (contact: string, rating: number | null) => c.query(
      `INSERT INTO chat_sessions (id, tenant_id, token_hash, visitor_name, visitor_contact, status, rating, first_reply_at) VALUES (?, ?, ?, 'Asha', ?, 'closed', ?, UTC_TIMESTAMP(3))`,
      [randomUUID(), tenantA, randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '').slice(0, 32), contact, rating]);
    try {
      await call('outbound', '1001', '+919830000001', 120, 300);   // main number, answered
      await call('outbound', '1001', '919830000002', null, 200);    // other number, not answered
      await call('inbound', '9830000002', '1001', null, 100);       // other number, missed incoming
      await call('inbound', '+919830000001', '1001', 60, 50);       // answered incoming
      await call('outbound', '1001', '+919830000099', 30, 40);      // the stranger
      await chat('asha@example.test', 4);                           // by e-mail, any case
      await chat('+919830000002', null);                            // by the other number
      await chat('9830000099', 5);                                  // the stranger
    } finally { await c.end(); }
    const due = new Date(Date.now() + 86_400_000).toISOString();
    await api(admin).post('/callbacks', { leadId, scheduledAt: due, note: 'Ask about the plan' }).expect(201);

    const v = (await api(agent).get(`/leads/${leadId}/overview`).expect(200)).body;
    expect(v.calls).toEqual({ total: 4, answered: 2, missedIncoming: 1, talkSeconds: expect.any(Number) });
    expect(v.calls.talkSeconds).toBeGreaterThan(0);
    expect(v.chats).toEqual({ total: 2, rated: 1, averageRating: 4 });
    expect(v.callbacks.pending).toBe(1);
    expect(v.recent.map((i: { kind: string }) => i.kind).filter((k: string) => k !== 'history').sort()).toEqual(['call', 'call', 'call', 'call', 'callback', 'chat', 'chat']);
    expect(v.recent[0].kind).toBe('callback'); // planned ahead, so it is first
    expect(new Date(v.firstContact).getTime()).toBeLessThan(new Date(v.lastContact).getTime());
    // no phone numbers in the text, so hiding numbers from agents still holds
    expect(JSON.stringify(v)).not.toMatch(/98300000/);
    const s = (await api(admin).get(`/leads/${strangerId}/overview`).expect(200)).body;
    expect(s.calls.total).toBe(1);
    expect(s.chats.total).toBe(1);
  });

  it('puts notes on the same timeline, and shows the agent who the chat visitor is', async () => {
    await api(agent).post(`/leads/${leadId}/notes`, { text: 'Wants the family plan' }).expect(204);
    const sessionId = randomUUID();
    const c = await ownerConnection();
    try {
      await c.query(
        `INSERT INTO chat_sessions (id, tenant_id, token_hash, visitor_name, visitor_contact, status, agent_id) VALUES (?, ?, ?, 'Asha', ' +91 98300-00002 ', 'active', ?)`,
        [sessionId, tenantA, randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, ''), agentId]);
    } finally { await c.end(); }

    const got = (await api(agent).get(`/leads/by-chat/${sessionId}`).expect(200)).body;
    expect(got.lead).toEqual({ id: leadId, name: 'Asha Rao' });
    expect(got.view.chats.total).toBe(3); // the number typed with spaces counts too
    expect(got.view.recent.some((i: { kind: string; summary: string }) => i.kind === 'history' && i.summary.startsWith('Wants the family plan'))).toBe(true);
    // not this agent's chat, and not this company's
    await api(other).get(`/leads/by-chat/${sessionId}`).expect(404);
    await api(adminB).get(`/leads/by-chat/${sessionId}`).expect(404);
  });

  it('shows it only to who can see the lead, and only inside the company', async () => {
    await api(other).get(`/leads/${leadId}/overview`).expect(404);
    await api(adminB).get(`/leads/${leadId}/overview`).expect(404);
    // the same digits in another company are another customer
    const lead = (await api(adminB).post('/leads', { name: 'Same digits', phone: '9830000001' }).expect(201)).body.id;
    expect((await api(adminB).get(`/leads/${lead}/overview`).expect(200)).body.calls.total).toBe(0);
  });
});
