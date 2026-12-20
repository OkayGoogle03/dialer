import { bearer, provision, RUN, startApp, TestApp, token } from './support/harness';
import { post, put } from './support/fixtures';

const PW = 'longenough123';
const A = `kb-${RUN}`;
const B = `kbb-${RUN}`;

describe('Knowledge base (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let agent: string;
  let other: string;

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin-${RUN}@example.test`, PW);
    await provision(t.platformDb, B, `other-${RUN}@example.test`, PW);
    admin = await token(t.http, A, `admin-${RUN}@example.test`, PW);
    other = await token(t.http, B, `other-${RUN}@example.test`, PW);
    await post(t.http, admin, '/users', { email: `ag-${RUN}@example.test`, displayName: 'Ag', password: PW, roles: ['agent'] });
    agent = await token(t.http, A, `ag-${RUN}@example.test`, PW);
  }, 120_000);
  afterAll(() => t?.close());

  const find = async (tok: string, q: string) => (await t.http.get(`/api/v1/knowledge?q=${encodeURIComponent(q)}`).set(bearer(tok)).expect(200)).body;

  it('is written by managers, searched by agents, and stays inside the company', async () => {
    const article = { title: 'Refund rules', body: 'Refunds take 7 working days.', tags: 'billing' };
    await post(t.http, agent, '/knowledge', article, 403);
    const { id } = await post(t.http, admin, '/knowledge', article);
    expect((await find(agent, 'REFUND 7 billing')).total).toBe(1);
    expect((await find(agent, 'refund warranty')).total).toBe(0);
    expect((await find(agent, '%')).total).toBe(0);
    expect((await find(other, '')).total).toBe(0);
    await put(t.http, other, `/knowledge/${id}`, article, 404);
    await put(t.http, admin, `/knowledge/${id}`, { ...article, active: false });
    expect((await find(agent, '')).total).toBe(0);
    expect((await find(admin, '')).total).toBe(1);
    await t.http.delete(`/api/v1/knowledge/${id}`).set(bearer(admin)).expect(204);
  });
});
