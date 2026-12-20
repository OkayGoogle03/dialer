import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { bearer, provision, RUN, startApp, TestApp, token } from './support/harness';
import { post } from './support/fixtures';
import { startSmtp } from './support/smtp';

const PW = 'longenough123';
const A = `wm-${RUN}`;

describe('Rules that message the customer (TiDB)', () => {
  let t: TestApp;
  let smtp: Awaited<ReturnType<typeof startSmtp>>;
  let sms: http.Server;
  const texts: { auth?: string; body: { to: string; message: string } }[] = [];
  let admin: string;
  let outcome: string;

  beforeAll(async () => {
    smtp = await startSmtp();
    sms = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => { texts.push({ auth: req.headers.authorization, body: JSON.parse(body) }); res.writeHead(200).end(); });
    });
    await new Promise<void>((r) => sms.listen(0, '127.0.0.1', r));
    Object.assign(process.env, { SMTP_URL: smtp.url, MAIL_FROM: 'dialer@example.test', WEBHOOK_ALLOW_PRIVATE: 'true' });
    t = await startApp();
    await provision(t.platformDb, A, `admin-${RUN}@example.test`, PW);
    admin = await token(t.http, A, `admin-${RUN}@example.test`, PW);
    const d = (await t.http.get('/api/v1/dispositions').set(bearer(admin)).expect(200)).body.find((x: { active: boolean; requiresCallback: boolean }) => x.active && !x.requiresCallback);
    outcome = d.id;
    await post(t.http, admin, '/integrations', { kind: 'sms', name: 'Texts', secret: 'sms-key', config: { host: '127.0.0.1', port: 80, tls: false, endpoint: `http://127.0.0.1:${(sms.address() as AddressInfo).port}/send` } });
    for (const action of ['email', 'sms']) await post(t.http, admin, '/workflow-rules', { name: `Thank ${action}`, dispositionId: outcome, action, message: 'Thank you for your time' });
  }, 120_000);

  afterAll(async () => {
    for (const k of ['SMTP_URL', 'MAIL_FROM', 'WEBHOOK_ALLOW_PRIVATE']) delete process.env[k];
    await t?.close();
    await smtp?.close();
    sms?.close();
  });

  const lead = (phone: string, email?: string) => post(t.http, admin, '/leads', { name: 'C', phone, ...(email ? { email } : {}) });
  const history = async (id: string) => JSON.stringify((await t.http.get(`/api/v1/leads/${id}`).set(bearer(admin)).expect(200)).body);

  it('sends both after the outcome is saved and says so on the lead', async () => {
    const { id } = await lead('9800000001', 'buyer@example.test');
    await post(t.http, admin, `/leads/${id}/disposition`, { dispositionId: outcome }, 200);
    expect(smtp.mails).toHaveLength(1);
    expect(smtp.mails[0]).toContain('buyer@example.test');
    expect(texts).toEqual([{ auth: 'Bearer sms-key', body: { to: '+919800000001', message: 'Thank you for your time', sender: null } }]);
    const h = await history(id);
    expect(h).toContain('e-mail sent');
    expect(h).toContain('SMS sent');
  });

  it('sends nothing without an address or after consent was withdrawn', async () => {
    await post(t.http, admin, '/consents', { phone: '9800000002', type: 'sms', status: 'withdrawn', source: 'phone call' });
    const { id } = await lead('9800000002');
    await post(t.http, admin, `/leads/${id}/disposition`, { dispositionId: outcome }, 200);
    expect(smtp.mails).toHaveLength(1);
    expect(texts).toHaveLength(1);
    const h = await history(id);
    expect(h).toContain('no e-mail address');
    expect(h).toContain('withdrew consent');
  });
});
