import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, DataTable, PageHeader, SelectField, TextField, confirmDialog } from '@dialer/ui';
import { api } from '../api/client';
import { errText, Notice } from '../components/kit';
import { t } from '../i18n';

type Kind = 'webhook' | 'sms' | 'email' | 'crm' | 'storage';
interface Integration { id: string; kind: Kind; name: string; status: 'active' | 'disabled'; config: Record<string, unknown>; hasSecret: boolean; lastTestAt: string | null; lastTestOk: boolean | null; lastTestMessage: string | null }
interface Log { id: string; event: string; ok: boolean; statusCode: number | null; durationMs: number | null; message: string | null; createdAt: string }

const KINDS: { value: Kind; label: string; help: string }[] = [
  { value: 'webhook', label: t('Webhook'), help: 'Sends events to your system as they happen. Delivery works now.' },
  { value: 'sms', label: t('SMS gateway'), help: 'Saved settings. Sending SMS from Dialer is not built yet; the connection can be tested.' },
  { value: 'email', label: t('Email server'), help: 'Saved settings. Email retrieval is not built yet; the connection can be tested.' },
  { value: 'crm', label: t('External CRM'), help: 'Saved settings. Use a webhook to push leads to a CRM today; the connection can be tested.' },
  { value: 'storage', label: t('Recording storage'), help: 'Saved settings. Recordings are not stored yet; the connection can be tested.' },
];
const EVENTS = [
  { value: 'lead.created', label: t('A lead is added') }, { value: 'lead.outcome', label: t('An agent saves a call outcome') }, { value: 'callback.created', label: t('A callback is set') },
  { value: 'dnc.added', label: t('A number is added to Do Not Call') }, { value: 'call.completed', label: t('A call ends') },
];
const label = (k: Kind) => KINDS.find((x) => x.value === k)?.label ?? k;
const target = (i: Integration) => (i.kind === 'webhook' ? String(i.config.url ?? '') : `${i.config.host}:${i.config.port}`);

export function IntegrationsPage() {
  const [rows, setRows] = useState<Integration[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [secretShown, setSecretShown] = useState<{ name: string; secret: string } | null>(null);
  const [logs, setLogs] = useState<{ name: string; items: Log[] } | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [result, setResult] = useState<{ id: string; ok: boolean; message: string } | null>(null);

  const load = useCallback(async () => {
    try { setRows(await api.get<Integration[]>('/integrations')); setError(null); } catch (e) { setError(errText(e, 'Failed to load the connections')); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function test(i: Integration) {
    setTesting(i.id); setResult(null);
    try { const r = await api.post<{ ok: boolean; message: string }>(`/integrations/${i.id}/test`); setResult({ id: i.id, ...r }); await load(); } catch (e) { setError(errText(e, 'The test could not run')); } finally { setTesting(null); }
  }
  async function toggle(i: Integration) {
    try { await api.patch(`/integrations/${i.id}`, { status: i.status === 'active' ? 'disabled' : 'active' }); await load(); } catch (e) { setError(errText(e, 'Could not change it')); }
  }
  async function remove(i: Integration) {
    if (!(await confirmDialog({ title: t('Delete this connection?'), message: t('"{name}" stops working and its log is deleted.', { name: i.name }), confirmLabel: t('Delete'), danger: true }))) return;
    try { await api.delete(`/integrations/${i.id}`); setLogs(null); await load(); } catch (e) { setError(errText(e, 'Delete failed')); }
  }
  async function showLogs(i: Integration) {
    try { setLogs({ name: i.name, items: await api.get<Log[]>(`/integrations/${i.id}/logs`) }); } catch (e) { setError(errText(e, 'Failed to load the log')); }
  }

  return (
    <>
      <PageHeader title={t('Integrations')} actions={<Button onClick={() => setAdding(!adding)}>{adding ? t('Close') : t('New connection')}</Button>} />
      <Notice>{t('Connect Dialer to other systems. A webhook sends a signed message to your web address each time something happens. Passwords are saved encrypted and are never shown again. Addresses must be on the public internet.')}</Notice>
      {secretShown && (
        <Alert tone="success">
          <strong>{secretShown.name}</strong>{' '}{t('is ready. Its signing secret is')}{' '}<code>{secretShown.secret}</code>{t('. Copy it now: it is not shown again. Your system uses it to check that a message really came from Dialer.')}{' '}<Button size="small" variant="secondary" onClick={() => setSecretShown(null)}>{t('I have copied it')}</Button>
        </Alert>
      )}
      {adding && <NewConnection onSaved={(name, secret) => { setAdding(false); if (secret) setSecretShown({ name, secret }); load(); }} />}
      {error && <Alert>{error}</Alert>}
      <DataTable
        rows={rows}
        rowKey={(i) => i.id}
        empty={t('No connections yet.')}
        columns={[
          { key: 'n', header: t('Connection'), render: (i) => <><strong>{i.name}</strong><div className="hint">{label(i.kind)} · {target(i)}</div></> },
          { key: 'e', header: t('Sends'), render: (i) => (i.kind === 'webhook' ? (i.config.events as string[]).join(', ') : '—') },
          { key: 's', header: t('Status'), render: (i) => <Badge tone={i.status === 'active' ? 'ok' : 'off'}>{i.status === 'active' ? t('On') : t('Off')}</Badge> },
          { key: 't', header: t('Last test'), render: (i) => (i.lastTestAt ? <><Badge tone={i.lastTestOk ? 'ok' : 'off'}>{i.lastTestOk ? t('Worked') : t('Failed')}</Badge><div className="hint">{new Date(i.lastTestAt).toLocaleString()}</div></> : <span className="hint">{t('Not tested')}</span>) },
          {
            key: 'a', header: '', render: (i) => (
              <div className="row">
                <Button size="small" busy={testing === i.id} onClick={() => test(i)}>{t('Test')}</Button>
                <Button size="small" variant="secondary" onClick={() => showLogs(i)}>{t('Log')}</Button>
                <Button size="small" variant="secondary" onClick={() => toggle(i)}>{i.status === 'active' ? t('Switch off') : t('Switch on')}</Button>
                <Button size="small" variant="danger" onClick={() => remove(i)}>{t('Delete')}</Button>
              </div>
            ),
          },
        ]}
      />
      {result && <Alert tone={result.ok ? 'success' : 'error'}>{result.ok ? t('Worked: ') : t('Failed: ')}{result.message}</Alert>}
      {logs && (
        <Card title={t('Log: {name}', { name: logs.name })}>
          {logs.items.length === 0 ? <p className="hint">{t('Nothing sent yet.')}</p> : (
            <ul className="hint" style={{ margin: 0, paddingLeft: 18 }}>
              {logs.items.map((l) => <li key={l.id}><strong>{new Date(l.createdAt).toLocaleString()}</strong> · {l.event} · {l.ok ? 'worked' : 'failed'}{l.statusCode ? ' ' + t('(HTTP {statusCode})', { statusCode: l.statusCode }) : ''}{l.durationMs !== null ? ' · ' + t('{durationMs} ms', { durationMs: l.durationMs }) : ''} · {l.message}</li>)}
            </ul>
          )}
          <Button size="small" variant="secondary" onClick={() => setLogs(null)}>{t('Close')}</Button>
        </Card>
      )}
    </>
  );
}

function NewConnection({ onSaved }: { onSaved: (name: string, secret?: string) => void }) {
  const [kind, setKind] = useState<Kind>('webhook');
  const [f, setF] = useState({ name: '', url: '', host: '', port: '443', username: '', secret: '', endpoint: '' });
  const [events, setEvents] = useState<string[]>(['lead.created']);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!f.name.trim()) return setError(t('Give the connection a name'));
    setBusy(true); setError(null);
    try {
      const config = kind === 'webhook' ? { url: f.url.trim(), events } : { host: f.host.trim(), port: Number(f.port), ...(f.username.trim() ? { username: f.username.trim() } : {}), ...(f.endpoint.trim() ? { endpoint: f.endpoint.trim() } : {}) };
      const r = await api.post<{ signingSecret?: string }>('/integrations', { kind, name: f.name.trim(), config, ...(kind !== 'webhook' && f.secret ? { secret: f.secret } : {}) });
      onSaved(f.name.trim(), r.signingSecret);
    } catch (err) { setError(errText(err, 'Could not save')); } finally { setBusy(false); }
  }

  return (
    <Card title={t('New connection')}>
      <form onSubmit={submit} noValidate style={{ maxWidth: 560 }}>
        {error && <Alert>{error}</Alert>}
        <SelectField label={t('Type')} value={kind} onChange={(e) => setKind(e.target.value as Kind)} options={KINDS.map((k) => ({ value: k.value, label: k.label }))} />
        <p className="hint" style={{ marginTop: 0 }}>{KINDS.find((k) => k.value === kind)?.help}</p>
        <TextField label={t('Name *')} value={f.name} onChange={set('name')} autoComplete="off" />
        {kind === 'webhook' ? (
          <>
            <TextField label={t('Web address (URL) *')} value={f.url} onChange={set('url')} autoComplete="off" placeholder="https://example.com/dialer-events" />
            <div className="field"><label>{t('Send when')}</label>
              <div className="checks">
                {EVENTS.map((ev) => <label key={ev.value}><input type="checkbox" checked={events.includes(ev.value)} onChange={() => setEvents(events.includes(ev.value) ? events.filter((x) => x !== ev.value) : [...events, ev.value])} /> {ev.label}</label>)}
              </div>
            </div>
          </>
        ) : (
          <>
            <TextField label={t('Server name or address *')} value={f.host} onChange={set('host')} autoComplete="off" placeholder="mail.example.com" />
            <TextField label={t('Port *')} type="number" value={f.port} onChange={set('port')} />
            <TextField label={t('User name')} value={f.username} onChange={set('username')} autoComplete="off" />
            <TextField label={t('Password or key')} type="password" value={f.secret} onChange={set('secret')} autoComplete="new-password" hint={t('Saved encrypted. It is never shown again.')} />
            {(kind === 'crm' || kind === 'sms' || kind === 'storage') && <TextField label={t('Endpoint (https://…)')} value={f.endpoint} onChange={set('endpoint')} autoComplete="off" />}
          </>
        )}
        <Button busy={busy}>{t('Save')}</Button>
      </form>
    </Card>
  );
}
