import { bearer, ownerConnection, provision, RUN, startApp, TestApp, token } from './support/harness';

const A = `ld-a-${RUN}`;
const B = `ld-b-${RUN}`;
const PW = 'lead-pass-1234';

describe('Dispositions, campaigns and leads APIs (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let adminB: string;
  let agent: string;
  let agentId: string;
  let otherAgentId: string;

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin@${A}.test`, PW);
    await provision(t.platformDb, B, `admin@${B}.test`, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    adminB = await token(t.http, B, `admin@${B}.test`, PW);
    const a1 = await t.http.post('/api/v1/users').set(bearer(admin)).send({ email: `a1@${A}.test`, displayName: 'Agent One', password: PW, roles: ['agent'] }).expect(201);
    const a2 = await t.http.post('/api/v1/users').set(bearer(admin)).send({ email: `a2@${A}.test`, displayName: 'Agent Two', password: PW, roles: ['agent'] }).expect(201);
    agentId = a1.body.id;
    otherAgentId = a2.body.id;
    agent = await token(t.http, A, `a1@${A}.test`, PW);
  });

  afterAll(async () => t?.close());

  const lead = (over: Record<string, unknown> = {}) => ({ name: 'Asha Rao', phone: '98765 43210', ...over });

  it('starts every tenant with the nine standard dispositions and protects them', async () => {
    const list = await t.http.get('/api/v1/dispositions').set(bearer(admin)).expect(200);
    expect(list.body.map((d: { code: string }) => d.code)).toEqual(['interested', 'not_interested', 'callback', 'no_answer', 'busy', 'invalid_number', 'wrong_number', 'converted', 'follow_up']);
    const cb = list.body.find((d: { code: string }) => d.code === 'callback');
    expect(cb).toMatchObject({ leadStatus: 'callback', requiresCallback: true, isSystem: true });
    await t.http.delete(`/api/v1/dispositions/${cb.id}`).set(bearer(admin)).expect(400);
    const custom = await t.http.post('/api/v1/dispositions').set(bearer(admin)).send({ code: 'site_visit', name: 'Site visit booked', leadStatus: 'interested' }).expect(201);
    await t.http.post('/api/v1/dispositions').set(bearer(admin)).send({ code: 'site_visit', name: 'Dup', leadStatus: 'interested' }).expect(409);
    await t.http.post('/api/v1/dispositions').set(bearer(admin)).send({ code: 'Bad Code', name: 'x', leadStatus: 'interested' }).expect(400);
    await t.http.patch(`/api/v1/dispositions/${custom.body.id}`).set(bearer(admin)).send({ name: 'Visit booked', active: false }).expect(200);
    await t.http.delete(`/api/v1/dispositions/${custom.body.id}`).set(bearer(admin)).expect(204);
    // an agent can read the list but not change it
    await t.http.get('/api/v1/dispositions').set(bearer(agent)).expect(200);
    await t.http.post('/api/v1/dispositions').set(bearer(agent)).send({ code: 'x1', name: 'x', leadStatus: 'new' }).expect(403);
    // another tenant has its own list
    const other = await t.http.get('/api/v1/dispositions').set(bearer(adminB)).expect(200);
    expect(other.body.map((d: { id: string }) => d.id)).not.toContain(cb.id);
  });

  it('runs a campaign through draft, active, paused and stopped', async () => {
    const c = await t.http.post('/api/v1/campaigns').set(bearer(admin)).send({ name: 'Spring sale', type: 'preview', windowStart: '09:00', windowEnd: '18:00' }).expect(201);
    expect(c.body).toMatchObject({ name: 'Spring sale', type: 'preview', status: 'draft', agentIds: [], leadCount: 0 });
    await t.http.post('/api/v1/campaigns').set(bearer(admin)).send({ name: 'Spring sale' }).expect(409);
    await t.http.post('/api/v1/campaigns').set(bearer(admin)).send({ name: 'Bad hours', windowStart: '18:00', windowEnd: '09:00' }).expect(400);
    await t.http.post('/api/v1/campaigns').set(bearer(admin)).send({ name: 'One hour only', windowStart: '09:00' }).expect(400);
    await t.http.post('/api/v1/campaigns').set(bearer(admin)).send({ name: 'Bad type', type: 'magic' }).expect(400);

    await t.http.post(`/api/v1/campaigns/${c.body.id}/activate`).set(bearer(admin)).expect(400); // nobody assigned yet
    await t.http.put(`/api/v1/campaigns/${c.body.id}/agents`).set(bearer(admin)).send({ ids: [agentId, '00000000-0000-4000-8000-000000000000'] }).expect(400);
    const withAgents = await t.http.put(`/api/v1/campaigns/${c.body.id}/agents`).set(bearer(admin)).send({ ids: [agentId] }).expect(200);
    expect(withAgents.body.agentCount).toBe(1);

    const active = await t.http.post(`/api/v1/campaigns/${c.body.id}/activate`).set(bearer(admin)).expect(200);
    expect(active.body.status).toBe('active');
    await t.http.post(`/api/v1/campaigns/${c.body.id}/activate`).set(bearer(admin)).expect(400);
    await t.http.delete(`/api/v1/campaigns/${c.body.id}`).set(bearer(admin)).expect(400); // running
    expect((await t.http.post(`/api/v1/campaigns/${c.body.id}/pause`).set(bearer(admin)).expect(200)).body.status).toBe('paused');
    expect((await t.http.post(`/api/v1/campaigns/${c.body.id}/activate`).set(bearer(admin)).expect(200)).body.status).toBe('active');
    expect((await t.http.post(`/api/v1/campaigns/${c.body.id}/stop`).set(bearer(admin)).expect(200)).body.status).toBe('stopped');
    await t.http.post(`/api/v1/campaigns/${c.body.id}/activate`).set(bearer(admin)).expect(400);
    await t.http.patch(`/api/v1/campaigns/${c.body.id}`).set(bearer(admin)).send({ name: 'Renamed' }).expect(400);

    await t.http.post('/api/v1/campaigns').set(bearer(agent)).send({ name: 'Nope' }).expect(403);
    await t.http.get(`/api/v1/campaigns/${c.body.id}`).set(bearer(adminB)).expect(404);
    await t.http.delete(`/api/v1/campaigns/${c.body.id}`).set(bearer(admin)).expect(204);
    await t.http.post('/api/v1/campaigns').set(bearer(admin)).send({ name: 'Spring sale' }).expect(201); // the name is free again
  });

  it('creates leads, checks the mobile number, and refuses a second lead with the same number', async () => {
    const l = await t.http.post('/api/v1/leads').set(bearer(admin)).send(lead({ email: 'asha@example.com', company: 'Acme' })).expect(201);
    expect(l.body).toMatchObject({ name: 'Asha Rao', phone: '+919876543210', status: 'new', email: 'asha@example.com' });
    await t.http.post('/api/v1/leads').set(bearer(admin)).send(lead({ phone: '+91 98765-43210' })).expect(409);
    await t.http.post('/api/v1/leads').set(bearer(admin)).send(lead({ phone: '12345' })).expect(400);
    await t.http.post('/api/v1/leads').set(bearer(admin)).send(lead({ phone: '9123456780', email: 'not-an-email' })).expect(400);
    await t.http.post('/api/v1/leads').set(bearer(agent)).send(lead({ phone: '9123456780' })).expect(403);
    // the same number in another tenant is a different lead
    await t.http.post('/api/v1/leads').set(bearer(adminB)).send(lead()).expect(201);
    const detail = await t.http.get(`/api/v1/leads/${l.body.id}`).set(bearer(admin)).expect(200);
    expect(detail.body.history.map((h: { kind: string }) => h.kind)).toEqual(['created']);
    await t.http.get(`/api/v1/leads/${l.body.id}`).set(bearer(adminB)).expect(404);
  });

  it('imports CSV, reports bad and repeated rows, and keeps every other row', async () => {
    const csv = ['Name,Phone,Email,Company', 'Ben,9123456780,ben@example.com,Beta', 'Chitra,91234 56781,,', ',9123456782,,', 'Dev,12345,,', 'Ben again,+91 91234 56780,,', 'Asha,9876543210,,', 'Esha,9123456783,bad-email,'].join('\n');
    const r = await t.http.post('/api/v1/leads/import').set(bearer(admin)).attach('file', Buffer.from(csv), 'leads.csv').expect(200);
    expect(r.body).toMatchObject({ total: 7, created: 2, duplicates: 2, invalid: 3 });
    expect(r.body.errors).toEqual(expect.arrayContaining([
      { row: 4, reason: 'The name is missing' }, { row: 5, reason: 'Not a valid mobile number' }, { row: 8, reason: 'The email address is not valid' },
    ]));
    await t.http.post('/api/v1/leads/import').set(bearer(admin)).attach('file', Buffer.from('Name,Email\nA,a@b.co'), 'x.csv').expect(400);
    await t.http.post('/api/v1/leads/import').set(bearer(admin)).attach('file', Buffer.from('x'), 'x.txt').expect(400);
    await t.http.post('/api/v1/leads/import').set(bearer(agent)).attach('file', Buffer.from(csv), 'leads.csv').expect(403);
    const again = await t.http.post('/api/v1/leads/import').set(bearer(admin)).attach('file', Buffer.from('Name,Phone\nBen,9123456780'), 'again.csv').expect(200);
    expect(again.body).toMatchObject({ created: 0, duplicates: 1 });
  });

  it('searches, filters, pages and exports', async () => {
    const q = await t.http.get('/api/v1/leads').query({ q: 'ben' }).set(bearer(admin)).expect(200);
    expect(q.body.items.map((i: { name: string }) => i.name)).toEqual(['Ben']);
    const page = await t.http.get('/api/v1/leads').query({ pageSize: 2, page: 1 }).set(bearer(admin)).expect(200);
    expect(page.body).toMatchObject({ total: 3, pageSize: 2 });
    expect(page.body.items).toHaveLength(2);
    await t.http.get('/api/v1/leads').query({ status: 'nonsense' }).set(bearer(admin)).expect(400);
    const csv = await t.http.get('/api/v1/leads/export').query({ status: 'new' }).set(bearer(admin)).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('+919123456780');
    expect(csv.text.split('\r\n').filter(Boolean)).toHaveLength(4);
  });

  it('allocates leads, shows agents only their own, and records every step in the history', async () => {
    const all = (await t.http.get('/api/v1/leads').set(bearer(admin))).body.items as { id: string; name: string }[];
    const camp = (await t.http.post('/api/v1/campaigns').set(bearer(admin)).send({ name: 'Allocation test' }).expect(201)).body;
    const mine = all.find((x) => x.name === 'Ben')!;
    const res = await t.http.post('/api/v1/leads/allocate').set(bearer(admin)).send({ leadIds: [mine.id, '00000000-0000-4000-8000-000000000000'], campaignId: camp.id, userId: agentId }).expect(200);
    expect(res.body).toEqual({ updated: 1, skipped: 1 });
    await t.http.post('/api/v1/leads/allocate').set(bearer(admin)).send({ leadIds: [mine.id] }).expect(400);
    await t.http.post('/api/v1/leads/allocate').set(bearer(admin)).send({ leadIds: [mine.id], userId: '00000000-0000-4000-8000-000000000000' }).expect(400);

    const seen = await t.http.get('/api/v1/leads').set(bearer(agent)).expect(200);
    expect(seen.body.items.map((i: { id: string }) => i.id)).toEqual([mine.id]);
    expect(seen.body.items[0]).toMatchObject({ status: 'assigned', campaignName: 'Allocation test', assignedUserName: 'Agent One' });
    const notMine = all.find((x) => x.name === 'Asha Rao')!;
    await t.http.get(`/api/v1/leads/${notMine.id}`).set(bearer(agent)).expect(404);
    await t.http.patch(`/api/v1/leads/${mine.id}`).set(bearer(agent)).send({ assignedUserId: otherAgentId }).expect(403);
    await t.http.patch(`/api/v1/leads/${mine.id}`).set(bearer(agent)).send({ remarks: 'Prefers evenings' }).expect(200);
    await t.http.post(`/api/v1/leads/${mine.id}/notes`).set(bearer(agent)).send({ text: 'Called, will think' }).expect(204);

    const kinds = (await t.http.get(`/api/v1/leads/${mine.id}`).set(bearer(agent))).body.history.map((h: { kind: string }) => h.kind);
    expect([...kinds].sort()).toEqual(['assigned', 'imported', 'note', 'updated']);
  });

  it('applies a disposition: sets the status, demands a callback time, and obeys the campaign list', async () => {
    const dispo = (await t.http.get('/api/v1/dispositions').set(bearer(admin))).body as { id: string; code: string }[];
    const id = (code: string) => dispo.find((d) => d.code === code)!.id;
    const mine = (await t.http.get('/api/v1/leads').set(bearer(agent))).body.items[0] as { id: string; campaignId: string };

    const done = await t.http.post(`/api/v1/leads/${mine.id}/disposition`).set(bearer(agent)).send({ dispositionId: id('interested'), remarks: 'Wants a quote' }).expect(200);
    expect(done.body).toMatchObject({ status: 'interested', remarks: 'Wants a quote' });
    await t.http.post(`/api/v1/leads/${mine.id}/disposition`).set(bearer(agent)).send({ dispositionId: id('callback') }).expect(400);
    await t.http.post(`/api/v1/leads/${mine.id}/disposition`).set(bearer(agent)).send({ dispositionId: id('callback'), nextFollowUpAt: '2020-01-01T10:00:00Z' }).expect(400);
    const when = new Date(Date.now() + 86_400_000).toISOString();
    const cb = await t.http.post(`/api/v1/leads/${mine.id}/disposition`).set(bearer(agent)).send({ dispositionId: id('callback'), nextFollowUpAt: when }).expect(200);
    expect(cb.body).toMatchObject({ status: 'callback', nextFollowUpAt: when });

    // the campaign only allows some outcomes
    await t.http.put(`/api/v1/campaigns/${mine.campaignId}/dispositions`).set(bearer(admin)).send({ ids: [id('converted')] }).expect(200);
    await t.http.post(`/api/v1/leads/${mine.id}/disposition`).set(bearer(agent)).send({ dispositionId: id('no_answer') }).expect(400);
    expect((await t.http.post(`/api/v1/leads/${mine.id}/disposition`).set(bearer(agent)).send({ dispositionId: id('converted') }).expect(200)).body.status).toBe('converted');
    await t.http.post(`/api/v1/leads/${mine.id}/disposition`).set(bearer(agent)).send({ dispositionId: 'not-a-uuid' }).expect(400);
  });

  it('archives before deleting, frees the number on delete, and keeps archived leads read-only', async () => {
    const l = (await t.http.post('/api/v1/leads').set(bearer(admin)).send(lead({ name: 'Temp', phone: '9000000001' })).expect(201)).body;
    await t.http.delete(`/api/v1/leads/${l.id}`).set(bearer(admin)).expect(400); // not archived yet
    const arch = await t.http.post(`/api/v1/leads/${l.id}/archive`).set(bearer(admin)).expect(200);
    expect(arch.body.archivedAt).not.toBeNull();
    await t.http.post(`/api/v1/leads/${l.id}/archive`).set(bearer(admin)).expect(400);
    await t.http.patch(`/api/v1/leads/${l.id}`).set(bearer(admin)).send({ name: 'Changed' }).expect(400);
    expect((await t.http.get('/api/v1/leads').query({ q: 'Temp' }).set(bearer(admin))).body.total).toBe(0);
    expect((await t.http.get('/api/v1/leads').query({ q: 'Temp', archived: 'yes' }).set(bearer(admin))).body.total).toBe(1);
    await t.http.post(`/api/v1/leads/${l.id}/restore`).set(bearer(admin)).expect(200);
    await t.http.post(`/api/v1/leads/${l.id}/archive`).set(bearer(admin)).expect(200);
    await t.http.delete(`/api/v1/leads/${l.id}`).set(bearer(admin)).expect(204);
    await t.http.get(`/api/v1/leads/${l.id}`).set(bearer(admin)).expect(404);
    await t.http.post('/api/v1/leads').set(bearer(admin)).send(lead({ name: 'Temp again', phone: '9000000001' })).expect(201);
    const oc = await ownerConnection();
    const [rows] = await oc.query('SELECT record_status, deleted_at FROM leads WHERE id = ?', [l.id]);
    await oc.end();
    expect((rows as { record_status: number }[])[0].record_status).toBe(0);
  });
});
