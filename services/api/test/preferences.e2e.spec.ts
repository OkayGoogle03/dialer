import { bearer, nextIp, provision, RUN, startApp, TestApp, token } from './support/harness';

const A = `pf-a-${RUN}`;
const PW = 'preferences-pass-1';

describe('Personal choices: dashboard cards and language (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let agent: string;

  const api = (tok: string) => ({
    get: (p: string) => t.http.get(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', nextIp()),
    put: (p: string, b: unknown) => t.http.put(`/api/v1${p}`).set(bearer(tok)).set('X-Forwarded-For', nextIp()).send(b as object),
  });

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin@${A}.test`, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    await t.http.post('/api/v1/users').set(bearer(admin)).set('X-Forwarded-For', nextIp()).send({ email: `a1@${A}.test`, displayName: 'Agent One', password: PW, roles: ['agent'] }).expect(201);
    agent = await token(t.http, A, `a1@${A}.test`, PW);
  });

  afterAll(async () => t?.close());

  it('starts with the standard layout in English', async () => {
    expect((await api(agent).get('/preferences').expect(200)).body).toEqual({ dashboard: null, language: 'en' });
  });

  it('keeps a person\'s cards and language, for that person only, and can go back to standard', async () => {
    const saved = (await api(agent).put('/preferences', { dashboard: { hidden: ['people'], order: ['today', 'calls'] }, language: 'hi' }).expect(200)).body;
    expect(saved).toEqual({ dashboard: { hidden: ['people'], order: ['today', 'calls'] }, language: 'hi' });
    expect((await api(agent).get('/preferences').expect(200)).body).toEqual(saved);
    expect((await api(admin).get('/preferences').expect(200)).body).toEqual({ dashboard: null, language: 'en' });
    // one setting can change without touching the other
    expect((await api(agent).put('/preferences', { language: 'en' }).expect(200)).body).toEqual({ dashboard: { hidden: ['people'], order: ['today', 'calls'] }, language: 'en' });
    expect((await api(agent).put('/preferences', { dashboard: null }).expect(200)).body).toEqual({ dashboard: null, language: 'en' });
  });

  it('refuses anything that is not a short list of card names or a known language', async () => {
    await api(agent).put('/preferences', { language: 'fr' }).expect(400);
    await api(agent).put('/preferences', { dashboard: { hidden: 'people' } }).expect(400);
    await api(agent).put('/preferences', { dashboard: { hidden: ['<script>'] } }).expect(400);
    await api(agent).put('/preferences', { dashboard: { order: Array.from({ length: 21 }, (_, i) => `card${String.fromCharCode(97 + (i % 26))}`) } }).expect(400);
    await api(agent).put('/preferences', { other: 1 }).expect(400);
    expect((await api(agent).get('/preferences').expect(200)).body).toEqual({ dashboard: null, language: 'en' });
  });
});
