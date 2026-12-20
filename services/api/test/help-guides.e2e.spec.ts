import { bearer, nextIp, provision, RUN, startApp, TestApp, token } from './support/harness';

const A = `hg-${RUN}`;
const PW = 'help-guides-pass-1';

describe('Help page guides kept in the database (TiDB)', () => {
  let t: TestApp;
  let admin: string;

  const get = (path: string, tok?: string) => {
    const r = t.http.get(`/api/v1/help/guides${path}`).set('X-Forwarded-For', nextIp());
    return tok ? r.set(bearer(tok)) : r;
  };

  beforeAll(async () => {
    t = await startApp();
    await provision(t.platformDb, A, `admin@${A}.test`, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    await t.platformDb.withPlatform(async (tx) => {
      await tx.execute(`DELETE FROM help_guide_parts`);
      for (const [part, text] of [[1, 'first-'], [2, 'second']] as const) {
        await tx.execute(`INSERT INTO help_guide_parts (lang, format, part, data) VALUES ('en', 'pptx', :p, :d)`, { p: part, d: Buffer.from(text) });
      }
    });
  });

  afterAll(async () => {
    await t?.platformDb.withPlatform((tx) => tx.execute(`DELETE FROM help_guide_parts`));
    await t?.close();
  });

  it('needs a signed-in person', async () => {
    await get('').expect(401);
    await get('/en/pptx/1').expect(401);
  });

  it('lists what is there and hands out each part unchanged', async () => {
    expect((await get('', admin).expect(200)).body).toEqual([{ lang: 'en', format: 'pptx', parts: 2 }]);
    const res = await get('/en/pptx/2', admin).buffer(true).parse((r, done) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => done(null, Buffer.concat(chunks)));
    }).expect(200);
    expect((res.body as Buffer).toString()).toBe('second');
    await get('/en/pptx/3', admin).expect(404);
    await get('/en/pptx/abc', admin).expect(400);
  });
});
