import { bearer, provision, RUN, startApp, TestApp, token } from './support/harness';

const A = `ag-a-${RUN}`;
const PW = 'agent-pass-1234';

describe('Agent states and next lead (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let ag1: string;
  let ag2: string;
  let ag1Id: string;
  let ag2Id: string;
  let campaign: { id: string };
  let accountId: string;

  const api = (tok: string) => ({
    get: (p: string) => t.http.get(`/api/v1${p}`).set(bearer(tok)),
    post: (p: string, b: unknown = {}) => t.http.post(`/api/v1${p}`).set(bearer(tok)).send(b as object),
    put: (p: string, b: unknown) => t.http.put(`/api/v1${p}`).set(bearer(tok)).send(b as object),
  });

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin@${A}.test`, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    const u1 = (await api(admin).post('/users', { email: `a1@${A}.test`, displayName: 'Agent One', password: PW, roles: ['agent'] }).expect(201)).body;
    const u2 = (await api(admin).post('/users', { email: `a2@${A}.test`, displayName: 'Agent Two', password: PW, roles: ['agent'] }).expect(201)).body;
    ag1Id = u1.id; ag2Id = u2.id;
    ag1 = await token(t.http, A, `a1@${A}.test`, PW);
    ag2 = await token(t.http, A, `a2@${A}.test`, PW);
    campaign = (await api(admin).post('/campaigns', { name: 'Console test', script: 'Say hello' }).expect(201)).body;
    await api(admin).put(`/campaigns/${campaign.id}/agents`, { ids: [ag1Id, ag2Id] }).expect(200);
    const server = (await api(admin).post('/call-servers', { name: 'PBX', host: '10.0.0.7', port: 8089, sipRealm: 'pbx.example.test' }).expect(201)).body;
    await t.http.put(`/api/v1/call-servers/${server.id}`).set(bearer(admin)).send({ status: 'active' }).expect(200);
    accountId = (await api(admin).post('/softphone-accounts', { userId: ag1Id, callServerId: server.id, sipId: '3001', password: 'agent-sip-secret-1' }).expect(201)).body.id;
  });

  afterAll(async () => t?.close());

  it('moves an agent through login, break and logout, and refuses what a person may not choose', async () => {
    expect((await api(ag1).get('/agent/state').expect(200)).body.state).toBe('logged_out');
    await api(ag1).post('/agent/state', { state: 'break' }).expect(400); // not logged in
    expect((await api(ag1).post('/agent/state', { state: 'available' }).expect(200)).body.state).toBe('available');
    await api(ag1).post('/agent/state', { state: 'in_call' }).expect(400);
    await api(ag1).post('/agent/state', { state: 'ringing' }).expect(400);
    await api(ag1).post('/agent/state', { state: 'flying' }).expect(400);
    expect((await api(ag1).post('/agent/state', { state: 'break' }).expect(200)).body.state).toBe('break');
    expect((await api(ag1).post('/agent/state', { state: 'available' }).expect(200)).body.state).toBe('available');
    // supervisors see who is working; an agent may not
    const live = (await api(admin).get('/agent/live').expect(200)).body;
    expect(live).toEqual([expect.objectContaining({ userId: ag1Id, state: 'available', displayName: 'Agent One' })]);
    await api(ag1).get('/agent/live').expect(403);
  });

  it('follows the call: ringing, in a call, then after-call work, then available again', async () => {
    const placed = (await api(ag1).post('/softphone/calls', { accountId, destination: '9555512345' }).expect(201)).body;
    const patch = (status: string) => t.http.patch(`/api/v1/softphone/calls/${placed.callId}`).set(bearer(ag1)).send({ status });
    await patch('ringing').expect(200);
    expect((await api(ag1).get('/agent/state')).body.state).toBe('ringing');
    await patch('answered').expect(200);
    expect((await api(ag1).get('/agent/state')).body.state).toBe('in_call');
    await api(ag1).post('/agent/state', { state: 'available' }).expect(400); // cannot leave a call by choosing
    await patch('completed').expect(200);
    expect((await api(ag1).get('/agent/state')).body.state).toBe('after_call_work');
    expect((await api(ag1).post('/agent/state', { state: 'available' }).expect(200)).body.state).toBe('available');
  });

  it('does not touch the state of someone who is not working in the console', async () => {
    const placed = (await api(ag1).post('/agent/state', { state: 'logged_out' }).expect(200)).body;
    expect(placed.state).toBe('logged_out');
    const call = (await api(ag1).post('/softphone/calls', { accountId, destination: '9555512346' }).expect(201)).body;
    await t.http.patch(`/api/v1/softphone/calls/${call.callId}`).set(bearer(ag1)).send({ status: 'ringing' }).expect(200);
    expect((await api(ag1).get('/agent/state')).body.state).toBe('logged_out');
    await t.http.patch(`/api/v1/softphone/calls/${call.callId}`).set(bearer(ag1)).send({ status: 'failed' }).expect(200);
    await api(ag1).post('/agent/state', { state: 'available' }).expect(200);
  });

  it('hands out the next lead from the campaign: never one on the Do Not Call list, never one twice', async () => {
    await api(admin).post('/leads', { name: 'Listed', phone: '9100000001', campaignId: campaign.id }).expect(201);
    await api(admin).post('/dnc', { phone: '9100000001' }).expect(201);
    await api(ag2).post('/agent/next-lead').expect(404); // campaign still a draft
    await api(admin).post('/leads', { name: 'First', phone: '9100000002', campaignId: campaign.id }).expect(201);
    await api(admin).post('/leads', { name: 'Second', phone: '9100000003', campaignId: campaign.id }).expect(201);
    await api(admin).post(`/campaigns/${campaign.id}/activate`).expect(200);

    // two agents ask at the same moment: each gets a different lead
    const [r1, r2] = await Promise.all([api(ag1).post('/agent/next-lead'), api(ag2).post('/agent/next-lead')]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    const names = [r1.body.lead.name, r2.body.lead.name].sort();
    expect(names).toEqual(['First', 'Second']);
    expect(r1.body.lead.assignedUserId).toBe(ag1Id);
    expect(r2.body.lead.assignedUserId).toBe(ag2Id);
    expect(r1.body.campaign).toMatchObject({ name: 'Console test', script: 'Say hello' });
    expect(r1.body.dispositions.map((d: { code: string }) => d.code)).toContain('interested');

    // asking again gives the agent the same lead (still theirs, not yet called), not a new one
    const again = await api(ag1).post('/agent/next-lead').expect(200);
    expect(again.body.lead.id).toBe(r1.body.lead.id);
    // nobody gets the listed lead
    await api(admin).post('/leads', { name: 'Third', phone: '9100000004', campaignId: campaign.id }).expect(201);
    const third = await api(ag1).post('/agent/next-lead').expect(200);
    expect(third.body.lead.id).toBe(r1.body.lead.id);
  });

  it('offers a due callback first, and skips a lead waiting for a later callback', async () => {
    const mine = (await api(ag1).post('/agent/next-lead').expect(200)).body.lead;
    const cb = (await api(admin).get('/dispositions')).body.find((d: { code: string }) => d.code === 'callback');
    await api(ag1).post(`/leads/${mine.id}/disposition`, { dispositionId: cb.id, nextFollowUpAt: new Date(Date.now() + 3_600_000).toISOString() }).expect(200);
    // its callback is in the future, so the next lead is a different one
    const next = (await api(ag1).post('/agent/next-lead').expect(200)).body.lead;
    expect(next.id).not.toBe(mine.id);
    // make the callback due by moving the lead's callback time into the past through the database owner
    const { ownerConnection } = await import('./support/harness');
    const oc = await ownerConnection();
    await oc.query(`UPDATE callbacks SET scheduled_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 5 MINUTE) WHERE lead_id = ?`, [mine.id]);
    await oc.end();
    const due = (await api(ag1).post('/agent/next-lead').expect(200)).body;
    expect(due.lead.id).toBe(mine.id);
    expect(due.reason).toMatch(/callback/i);
  });

  it('respects the campaign status', async () => {
    await api(admin).post(`/campaigns/${campaign.id}/pause`).expect(200);
    await api(ag2).post('/agent/next-lead').expect(404);
    await api(admin).post(`/campaigns/${campaign.id}/activate`).expect(200);
  });

  it('shows how a campaign queue stands, holding back numbers on the Do Not Call list', async () => {
    const q = (await api(admin).get(`/campaigns/${campaign.id}/queue`).expect(200)).body;
    expect(q.blockedByDnc).toBe(1); // the listed lead
    expect(q.callable).toBeGreaterThanOrEqual(2);
    expect(q.byStatus).toMatchObject({ assigned: expect.any(Number) });
    expect(q.callbacksWaiting).toBe(1);
    await api(ag1).get(`/campaigns/${campaign.id}/queue`).expect(200); // agents can read campaigns
    await t.http.get(`/api/v1/campaigns/${campaign.id}/queue`).expect(401);
  });

  it('recognises a caller by their number', async () => {
    const hit = (await api(ag1).get('/agent/caller?phone=91000 00002').expect(200)).body;
    expect(hit).toMatchObject({ found: true, name: 'First' });
    expect((await api(ag1).get('/agent/caller?phone=9876012345').expect(200)).body).toMatchObject({ found: false, leadId: null });
    expect((await api(ag1).get('/agent/caller?phone=2001').expect(200)).body.found).toBe(false);
  });

  it('lists calls that rang and were never answered', async () => {
    const inc = (await api(ag1).post('/softphone/calls/incoming', { accountId, from: '9100000003' }).expect(201)).body;
    await t.http.patch(`/api/v1/softphone/calls/${inc.callId}`).set(bearer(ag1)).send({ status: 'failed', cause: 'no_answer' }).expect(200);
    const answered = (await api(ag1).post('/softphone/calls/incoming', { accountId, from: '9100000009' }).expect(201)).body;
    await t.http.patch(`/api/v1/softphone/calls/${answered.callId}`).set(bearer(ag1)).send({ status: 'answered' }).expect(200);
    await t.http.patch(`/api/v1/softphone/calls/${answered.callId}`).set(bearer(ag1)).send({ status: 'completed' }).expect(200);
    const missed = (await api(ag1).get('/agent/missed-calls').expect(200)).body;
    expect(missed.map((m: { from: string }) => m.from)).toEqual(['9100000003']);
    expect(missed[0]).toMatchObject({ leadName: 'Second', agentName: 'Agent One' });
    expect((await api(ag2).get('/agent/missed-calls').expect(200)).body).toEqual([]); // another agent's missed calls are not theirs
    expect((await api(admin).get('/agent/missed-calls').expect(200)).body).toHaveLength(1);
  });
});
