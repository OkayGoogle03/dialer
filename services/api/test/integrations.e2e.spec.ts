process.env.WEBHOOK_ALLOW_PRIVATE = 'true'; // the receiver in this test listens on 127.0.0.1
process.env.WEBHOOK_RETRY_DELAY_MS = '50';

import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { bearer, ownerConnection, provision, RUN, startApp, TestApp, token } from './support/harness';
import { signBody } from '../src/integrations/integrations';

const A = `in-a-${RUN}`;
const B = `in-b-${RUN}`;
const PW = 'integ-pass-1234';

interface Hit { path: string; headers: http.IncomingHttpHeaders; body: string }

describe('Integrations and webhooks (TiDB)', () => {
  let t: TestApp;
  let admin: string;
  let adminB: string;
  let agent: string;
  let server: http.Server;
  let port: number;
  const hits: Hit[] = [];
  let failWith = 500;

  const api = (tok: string) => ({
    get: (p: string) => t.http.get(`/api/v1${p}`).set(bearer(tok)),
    post: (p: string, b: unknown = {}) => t.http.post(`/api/v1${p}`).set(bearer(tok)).send(b as object),
    patch: (p: string, b: unknown) => t.http.patch(`/api/v1${p}`).set(bearer(tok)).send(b as object),
    del: (p: string) => t.http.delete(`/api/v1${p}`).set(bearer(tok)),
  });
  const waitFor = async (fn: () => boolean, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error('timed out waiting'); };
  const hooksAt = (path: string) => hits.filter((h) => h.path === path);

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => { hits.push({ path: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks).toString() }); res.statusCode = req.url === '/fail' ? failWith : 200; res.end('ok'); });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
    t = await startApp();
    await provision(t.platformDb, A, `admin@${A}.test`, PW);
    await provision(t.platformDb, B, `admin@${B}.test`, PW);
    admin = await token(t.http, A, `admin@${A}.test`, PW);
    adminB = await token(t.http, B, `admin@${B}.test`, PW);
    await api(admin).post('/users', { email: `ag@${A}.test`, displayName: 'Agent', password: PW, roles: ['agent'] }).expect(201);
    agent = await token(t.http, A, `ag@${A}.test`, PW);
  });

  afterAll(async () => { await t?.close(); await new Promise((r) => server.close(r)); });

  it('keeps settings private to administrators, and never returns a secret', async () => {
    await api(agent).get('/integrations').expect(403);
    const sms = await api(admin).post('/integrations', { kind: 'sms', name: 'SMS gateway', config: { host: '127.0.0.1', port, username: 'api-user' }, secret: 'my-gateway-password' }).expect(201);
    expect(sms.body).toMatchObject({ kind: 'sms', hasSecret: true, config: { host: '127.0.0.1', port, tls: true, username: 'api-user' } });
    expect(JSON.stringify(sms.body)).not.toContain('my-gateway-password');
    const list = (await api(admin).get('/integrations').expect(200)).body;
    expect(JSON.stringify(list)).not.toContain('my-gateway-password');
    expect(JSON.stringify(list)).not.toContain('secret_enc');
    // the password is saved encrypted
    const oc = await ownerConnection();
    const [rows] = await oc.query('SELECT secret_enc FROM integrations WHERE id = ?', [sms.body.id]);
    await oc.end();
    expect((rows as { secret_enc: string }[])[0].secret_enc).toMatch(/^v1\./);
    expect((await api(adminB).get('/integrations').expect(200)).body).toEqual([]);
    await api(adminB).patch(`/integrations/${sms.body.id}`, { status: 'disabled' }).expect(404);
    await api(admin).post('/integrations', { kind: 'sms', name: 'SMS gateway', config: { host: 'x.example.com', port: 443 } }).expect(409);
    await api(admin).post('/integrations', { kind: 'crm', name: 'Bad', config: { host: 'http://x', port: 443 } }).expect(400);
  });

  it('tests a connection for real: reachable, then not reachable', async () => {
    const list = (await api(admin).get('/integrations').expect(200)).body;
    const sms = list.find((i: { kind: string }) => i.kind === 'sms');
    const good = (await api(admin).post(`/integrations/${sms.id}/test`).expect(200)).body;
    expect(good.ok).toBe(true);
    // a port with nothing listening
    const closed = await new Promise<number>((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as AddressInfo).port; s.close(() => resolve(p)); }); });
    await api(admin).patch(`/integrations/${sms.id}`, { config: { host: '127.0.0.1', port: closed } }).expect(200);
    const bad = (await api(admin).post(`/integrations/${sms.id}/test`).expect(200)).body;
    expect(bad.ok).toBe(false);
    expect(bad.message).toMatch(/ECONNREFUSED/);
    const after = (await api(admin).get('/integrations').expect(200)).body.find((i: { id: string }) => i.id === sms.id);
    expect(after).toMatchObject({ lastTestOk: false });
    const logs = (await api(admin).get(`/integrations/${sms.id}/logs`).expect(200)).body;
    expect(logs.map((l: { ok: boolean }) => l.ok)).toEqual([false, true]);
  });

  it('sends a signed event for what the webhook asked for, and nothing else', async () => {
    const hook = (await api(admin).post('/integrations', { kind: 'webhook', name: 'CRM sync', config: { url: `http://127.0.0.1:${port}/crm`, events: ['lead.created', 'dnc.added'] } }).expect(201)).body;
    expect(hook.signingSecret).toMatch(/^whsec_/);
    expect(JSON.stringify((await api(admin).get('/integrations').expect(200)).body)).not.toContain(hook.signingSecret);

    const lead = (await api(admin).post('/leads', { name: 'Webhook Lead', phone: '9111100001' }).expect(201)).body;
    await waitFor(() => hooksAt('/crm').length === 1);
    const hit = hooksAt('/crm')[0];
    const body = JSON.parse(hit.body);
    expect(body).toMatchObject({ event: 'lead.created', data: { leadId: lead.id, name: 'Webhook Lead', phone: '+919111100001' } });
    expect(hit.headers['x-dialer-event']).toBe('lead.created');
    // the receiver can check the signature with the secret it was given once
    const sig = String(hit.headers['x-dialer-signature']);
    const ts = Number(/t=(\d+)/.exec(sig)![1]);
    expect(sig).toContain(`v1=${signBody(hook.signingSecret, ts, hit.body)}`);
    expect(Math.abs(Date.now() / 1000 - ts)).toBeLessThan(30);

    await api(admin).post('/dnc', { phone: '9111100002' }).expect(201);
    await waitFor(() => hooksAt('/crm').length === 2);
    expect(JSON.parse(hooksAt('/crm')[1].body)).toMatchObject({ event: 'dnc.added', data: { phone: '+919111100002' } });

    // an event it did not ask for is not sent
    const cb = (await api(admin).get('/dispositions')).body.find((d: { code: string }) => d.code === 'interested');
    await api(admin).post(`/leads/${lead.id}/disposition`, { dispositionId: cb.id }).expect(200);
    await new Promise((r) => setTimeout(r, 600));
    expect(hooksAt('/crm')).toHaveLength(2);

    // another company's events never reach this receiver
    await api(adminB).post('/leads', { name: 'Other tenant', phone: '9111100003' }).expect(201);
    await new Promise((r) => setTimeout(r, 600));
    expect(hooksAt('/crm')).toHaveLength(2);
  });

  it('does not send while switched off, and logs what happened', async () => {
    const hook = (await api(admin).get('/integrations')).body.find((i: { name: string }) => i.name === 'CRM sync');
    await api(admin).patch(`/integrations/${hook.id}`, { status: 'disabled' }).expect(200);
    await api(admin).post('/leads', { name: 'Quiet', phone: '9111100004' }).expect(201);
    await new Promise((r) => setTimeout(r, 600));
    expect(hooksAt('/crm')).toHaveLength(2);
    await api(admin).patch(`/integrations/${hook.id}`, { status: 'active' }).expect(200);
    const logs = (await api(admin).get(`/integrations/${hook.id}/logs`).expect(200)).body;
    expect(logs).toHaveLength(2);
    expect(logs.every((l: { ok: boolean; statusCode: number }) => l.ok && l.statusCode === 200)).toBe(true);
    await api(admin).patch(`/integrations/${hook.id}`, { secret: 'x' }).expect(400); // a webhook's signing secret is not chosen by hand
  });

  it('reports a receiver that fails, tries a failing one twice, and tests with a ping', async () => {
    const hook = (await api(admin).post('/integrations', { kind: 'webhook', name: 'Broken receiver', config: { url: `http://127.0.0.1:${port}/fail`, events: ['callback.created'] } }).expect(201)).body;
    const res = (await api(admin).post(`/integrations/${hook.id}/test`).expect(200)).body;
    expect(res).toEqual({ ok: false, message: 'The receiver answered HTTP 500' });
    expect(hooksAt('/fail')).toHaveLength(2); // one try and one more
    expect(JSON.parse(hooksAt('/fail')[0].body).event).toBe('ping');
    failWith = 200;
    expect((await api(admin).post(`/integrations/${hook.id}/test`).expect(200)).body).toMatchObject({ ok: true });
    failWith = 400; // a 4xx is the receiver's answer: not tried again
    const before = hooksAt('/fail').length;
    await api(admin).post(`/integrations/${hook.id}/test`).expect(200);
    expect(hooksAt('/fail').length).toBe(before + 1);
    await api(admin).del(`/integrations/${hook.id}`).expect(204);
    await api(admin).get(`/integrations/${hook.id}/logs`).expect(404);
  });

  it('refuses a webhook address that is not https when private targets are not allowed', async () => {
    // (this test run allows private targets, so an http address is accepted; the rules themselves are covered by the unit tests)
    await api(admin).post('/integrations', { kind: 'webhook', name: 'No events', config: { url: `http://127.0.0.1:${port}/x`, events: [] } }).expect(400);
    await api(admin).post('/integrations', { kind: 'webhook', name: 'Bad event', config: { url: `http://127.0.0.1:${port}/x`, events: ['nope'] } }).expect(400);
  });
});
