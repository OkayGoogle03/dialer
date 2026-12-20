import { bearer, provision, RUN, startApp, TestApp, token } from './support/harness';
import { post, put } from './support/fixtures';

const PW = 'longenough123';
const A = `lf-${RUN}`;
const B = `lfb-${RUN}`;

describe('Extra lead fields (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let other: string;

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin-${RUN}@example.test`, PW);
    await provision(t.platformDb, B, `other-${RUN}@example.test`, PW);
    admin = await token(t.http, A, `admin-${RUN}@example.test`, PW);
    other = await token(t.http, B, `other-${RUN}@example.test`, PW);
  }, 120_000);
  afterAll(() => t?.close());

  it('fills the fields from the columns of an imported file', async () => {
    const plan = await post(t.http, other, '/lead-fields', { label: 'Plan', labelHi: 'योजना', type: 'choice', choices: ['Gold', 'Silver'] });
    const since = await post(t.http, other, '/lead-fields', { label: 'Member since', type: 'date' });
    const csv = 'Name,Phone,योजना,member  SINCE\nA,9800000021,gold,5/1/2027\nB,9800000022,Bronze,\nC,9800000023,,31-02-2027\nD,9800000024,,\n';
    const r = (await t.http.post('/api/v1/leads/import').set(bearer(other)).attach('file', Buffer.from(csv, 'utf8'), 'leads.csv').expect(200)).body;
    expect([r.created, r.invalid]).toEqual([2, 2]);
    expect(JSON.stringify(r.errors)).toContain('listed choices');
    const items = (await t.http.get('/api/v1/leads').set(bearer(other)).expect(200)).body.items as { name: string; customValues: Record<string, string> }[];
    expect(items.find((l) => l.name === 'A')!.customValues).toEqual({ [plan.key]: 'Gold', [since.key]: '2027-01-05' });
    expect(items.find((l) => l.name === 'D')!.customValues).toEqual({});
  });

  it('checks what is typed against the kind of field, keeps it on the lead and inside the company', async () => {
    const policy = await post(t.http, admin, '/lead-fields', { label: 'Policy', labelHi: 'पॉलिसी', type: 'choice', choices: ['Life', 'Health'] });
    const due = await post(t.http, admin, '/lead-fields', { label: 'Due date', type: 'date' });
    await post(t.http, admin, '/lead-fields', { label: 'Empty', type: 'choice' }, 400);
    expect((await t.http.get('/api/v1/lead-fields').set(bearer(other)).expect(200)).body.map((f: { id: string }) => f.id)).not.toContain(policy.id);

    const lead = await post(t.http, admin, '/leads', { name: 'C', phone: '9800000011', customValues: { [policy.key]: 'Life' } });
    expect(lead.customValues).toEqual({ [policy.key]: 'Life' });
    const patch = (body: object, status = 200) => t.http.patch(`/api/v1/leads/${lead.id}`).set(bearer(admin)).send(body).expect(status);
    await patch({ customValues: { [policy.key]: 'Car' } }, 400);
    await patch({ customValues: { [due.key]: 'soon' } }, 400);
    await patch({ customValues: { f_nothing: 'x' } }, 400);
    expect((await patch({ customValues: { [due.key]: '2027-01-05' } })).body.customValues).toEqual({ [policy.key]: 'Life', [due.key]: '2027-01-05' });
    expect((await patch({ customValues: { [policy.key]: '' } })).body.customValues).toEqual({ [due.key]: '2027-01-05' });

    const csv = (await t.http.get('/api/v1/leads/export').set(bearer(admin)).expect(200)).text;
    expect(csv).toContain('Due date');
    expect(csv).toContain('2027-01-05');

    await put(t.http, admin, `/lead-fields/${due.id}`, { label: 'Due date', type: 'text' }, 400);
    await put(t.http, admin, `/lead-fields/${due.id}`, { label: 'Due date', type: 'date', active: false });
    await patch({ customValues: { [due.key]: '2027-02-01' } }, 400);
  });
});
