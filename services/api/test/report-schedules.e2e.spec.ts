import { nextRun, period } from '../src/reports/schedules';
import { bearer, provision, RUN, startApp, TestApp, token } from './support/harness';
import { post, put } from './support/fixtures';
import { startSmtp } from './support/smtp';

const PW = 'longenough123';
const SECRET = 'cron-secret-for-tests-0123456789';
const A = `rs-${RUN}`;
const B = `rsb-${RUN}`;
const person = (n: string) => `${n}-${RUN}@example.test`;

describe('Scheduled, e-mailed reports (TiDB)', () => {
  let t: TestApp;
  let smtp: Awaited<ReturnType<typeof startSmtp>>;
  let admin: string;
  let agent: string;
  let other: string;
  let adminId: string;
  let agentId: string;
  let id: string;

  beforeAll(async () => {
    smtp = await startSmtp();
    Object.assign(process.env, { SMTP_URL: smtp.url, MAIL_FROM: 'dialer@example.test', CRON_SECRET: SECRET });
    t = await startApp();
    await provision(t.platformDb, A, person('admin'), PW);
    await provision(t.platformDb, B, person('other'), PW);
    admin = await token(t.http, A, person('admin'), PW);
    other = await token(t.http, B, person('other'), PW);
    agentId = (await post(t.http, admin, '/users', { email: person('ag'), displayName: 'Ag', password: PW, roles: ['agent'] })).id;
    agent = await token(t.http, A, person('ag'), PW);
    adminId = (await t.http.get('/api/v1/users').set(bearer(admin)).expect(200)).body.items.find((u: { email: string }) => u.email === person('admin')).id;
  }, 120_000);

  afterAll(async () => {
    for (const k of ['SMTP_URL', 'MAIL_FROM', 'CRON_SECRET']) delete process.env[k];
    await t?.close();
    await smtp?.close();
  });

  const run = (auth = `Bearer ${SECRET}`) => t.http.post('/api/v1/jobs/run').set('Authorization', auth);
  const overdue = () => t.platformDb.withPlatform((tx) => tx.execute(`UPDATE report_schedules SET next_run_at = :at WHERE id = :id`, { id, at: new Date(Date.now() - 60_000) }));

  it('works out when to send and which days to cover, in India time', () => {
    const now = new Date('2026-12-20T02:00:00Z'); // Sunday 07:30 in India
    expect(nextRun('daily', now).toISOString()).toBe('2026-12-21T01:30:00.000Z');
    expect(nextRun('weekly', now).toISOString()).toBe('2026-12-21T01:30:00.000Z');
    expect(nextRun('monthly', now).toISOString()).toBe('2027-01-01T01:30:00.000Z');
    expect(period('daily', now)).toEqual({ from: '2026-12-19', to: '2026-12-19' });
    expect(period('weekly', now)).toEqual({ from: '2026-12-13', to: '2026-12-19' });
    expect(period('monthly', now)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
  });

  it('is set up only by someone who may export, for people who may export', async () => {
    const dto = { name: 'Morning', reportKey: 'agent-performance', format: 'csv', frequency: 'daily', recipients: [adminId] };
    await t.http.post('/api/v1/report-schedules').set(bearer(agent)).send(dto).expect(403);
    await post(t.http, admin, '/report-schedules', { ...dto, recipients: [agentId] }, 400);
    await post(t.http, admin, '/report-schedules', { ...dto, reportKey: 'nothing' }, 404);
    id = (await post(t.http, admin, '/report-schedules', dto)).id;
    expect((await t.http.get('/api/v1/report-schedules').set(bearer(other)).expect(200)).body.items).toEqual([]);
    await t.http.delete(`/api/v1/report-schedules/${id}`).set(bearer(other)).expect(404);
  });

  it('is sent once when due, and only by a caller who knows the secret', async () => {
    await run('Bearer wrong').expect(403);
    expect((await run().expect(200)).body).toEqual({ sent: 0, failed: 0 });
    await overdue();
    const before = smtp.mails.length;
    const both = await Promise.all([run(), run()]);
    expect(both.reduce((n, r) => n + r.body.sent, 0)).toBe(1);
    expect(smtp.mails.length).toBe(before + 1);
    expect(smtp.mails[before]).toContain(person('admin'));
    expect(smtp.mails[before]).toContain('agent-performance_');
    const [item] = (await t.http.get('/api/v1/report-schedules').set(bearer(admin)).expect(200)).body.items;
    expect(item.lastResult).toBe('Sent to 1');
    expect(new Date(item.nextRunAt).getTime()).toBeGreaterThan(Date.now());
  });

  it('sends nothing while switched off', async () => {
    await put(t.http, admin, `/report-schedules/${id}/active`, { active: false });
    await overdue();
    expect((await run().expect(200)).body.sent).toBe(0);
    await t.http.delete(`/api/v1/report-schedules/${id}`).set(bearer(admin)).expect(204);
  });
});
