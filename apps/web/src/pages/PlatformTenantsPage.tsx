import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, DataTable, PageHeader, SelectField, TextField, promptDialog, PAGE_SIZES } from '@dialer/ui';
import { createTenantSchema, fieldErrors } from '@dialer/validation';
import { api, ApiError, Page, TenantSummary } from '../api/client';
import { t as tr } from '../i18n';

const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? [e.message, ...((e.details as string[]) ?? [])].join(' — ') : fallback);

/** Super Admin: tenant list, create, suspend/reactivate. Visible only when /auth/me says isPlatformAdmin (server re-checks every call). */
export function PlatformTenantsPage() {
  const [page, setPage] = useState<Page<TenantSummary> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [at, setAt] = useState(1);
  const [size, setSize] = useState(PAGE_SIZES[0]);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    const qs = new URLSearchParams({ limit: String(size), offset: String((at - 1) * size), ...(search ? { search } : {}), ...(status ? { status } : {}) });
    try {
      setPage(await api.get<Page<TenantSummary>>(`/platform/tenants?${qs}`));
    } catch (e) {
      setError(errText(e, 'Failed to load tenants'));
    }
  }, [search, status, at, size]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  const [speech, setSpeech] = useState<TenantSummary | null>(null);

  async function suspend(t: TenantSummary) {
    const reason = await promptDialog({ title: tr('Suspend {name}?', { name: t.name }), message: tr('All its users will be signed out.'), inputLabel: tr('Reason'), minLength: 3, confirmLabel: tr('Suspend'), danger: true });
    if (!reason || reason.trim().length < 3) return;
    try {
      await api.post(`/platform/tenants/${t.id}/suspend`, { reason: reason.trim() });
      await load();
    } catch (e) {
      setError(errText(e, 'Suspend failed'));
    }
  }

  async function reactivate(t: TenantSummary) {
    try {
      await api.post(`/platform/tenants/${t.id}/reactivate`);
      await load();
    } catch (e) {
      setError(errText(e, 'Reactivate failed'));
    }
  }

  return (
    <>
      <PageHeader title={tr('Tenants')} actions={<Button onClick={() => setCreating((c) => !c)}>{creating ? tr('Cancel') : tr('New tenant')}</Button>} />
      {creating && <CreateTenantForm onCreated={() => { setCreating(false); load(); }} />}
      <div className="row" style={{ marginBottom: 16 }}>
        <div style={{ minWidth: 240 }}><TextField label={tr('Search')} value={search} onChange={(e) => { setSearch(e.target.value); setAt(1); }} placeholder={tr('Name or slug')} /></div>
        <div style={{ minWidth: 160 }}>
          <SelectField label={tr('Status')} value={status} onChange={(e) => setStatus(e.target.value)}
            options={[{ value: '', label: tr('All') }, { value: 'active', label: tr('Active') }, { value: 'suspended', label: tr('Suspended') }, { value: 'closed', label: tr('Closed') }]} />
        </div>
      </div>
      {speech && <TranscriptionSettings key={speech.id} tenant={speech} onClose={() => setSpeech(null)} />}
      <DataTable
        paging={{ page: at, pageSize: size, total: page?.total ?? 0, onPage: setAt, onPageSize: setSize }}
        rows={page?.items ?? null}
        error={error}
        rowKey={(t) => t.id}
        empty={tr('No tenants match.')}
        columns={[
          { key: 'name', header: tr('Tenant'), render: (t) => <><strong>{t.name}</strong><div className="hint">{t.slug}{t.isPlatform ? tr(' · platform') : ''}</div></> },
          { key: 'plan', header: tr('Plan'), render: (t) => t.planKey ?? '—' },
          { key: 'users', header: tr('Users'), render: (t) => t.userCount },
          { key: 'status', header: tr('Status'), render: (t) => <><Badge tone={t.status === 'active' ? 'ok' : 'off'}>{t.status}</Badge>{t.suspendedReason && <div className="hint">{t.suspendedReason}</div>}</> },
          { key: 'created', header: tr('Created'), render: (t) => new Date(t.createdAt).toLocaleDateString() },
          {
            key: 'actions', header: '', render: (t) => t.isPlatform ? null : t.status === 'active'
              ? <div className="row"><Button size="small" variant="secondary" onClick={() => setSpeech(t)}>{tr('Transcription')}</Button><Button size="small" variant="danger" onClick={() => suspend(t)}>{tr('Suspend')}</Button></div>
              : t.status === 'suspended' ? <Button size="small" variant="secondary" onClick={() => reactivate(t)}>{tr('Reactivate')}</Button> : null,
          },
        ]}
      />
    </>
  );
}

function CreateTenantForm({ onCreated }: { onCreated: () => void }) {
  const [f, setF] = useState({ slug: '', name: '', planKey: 'starter', adminEmail: '', adminName: '', adminPassword: '' });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = createTenantSchema.safeParse(f);
    if (!parsed.success) return setErrs(fieldErrors(parsed.error));
    setErrs({});
    setBusy(true);
    setError(null);
    try {
      await api.post('/platform/tenants', parsed.data);
      onCreated();
    } catch (err) {
      setError(errText(err, 'Create failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title={tr('New tenant')} className="stack">
      <form onSubmit={submit} noValidate style={{ maxWidth: 520 }}>
        {error && <Alert>{error}</Alert>}
        <TextField label={tr('Company name')} value={f.name} onChange={set('name')} error={errs.name} />
        <TextField label={tr('Company ID (slug)')} value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value.toLowerCase() })} error={errs.slug} hint={tr('Used at login, e.g. acme')} />
        <SelectField label={tr('Plan')} value={f.planKey} onChange={set('planKey')} options={[{ value: 'starter', label: tr('Starter') }, { value: 'growth', label: tr('Growth') }, { value: 'enterprise', label: tr('Enterprise') }]} />
        <TextField label={tr('Admin name')} value={f.adminName} onChange={set('adminName')} error={errs.adminName} />
        <TextField label={tr('Admin email')} type="email" value={f.adminEmail} onChange={set('adminEmail')} error={errs.adminEmail} />
        <TextField label={tr('Admin initial password')} type="password" autoComplete="new-password" value={f.adminPassword} onChange={set('adminPassword')} error={errs.adminPassword} hint={tr('At least 12 characters with a letter and a digit.')} />
        <Button busy={busy}>{tr('Create tenant')}</Button>
      </form>
    </Card>
  );
}

const SPEECH_LANGUAGES = [{ value: 'en', label: tr('English') }, { value: 'hi', label: tr('Hindi') }, { value: 'mr', label: tr('Marathi') }];

/** Live call transcription for one company. Only the platform admin can change it: the platform pays for every minute. */
function TranscriptionSettings({ tenant, onClose }: { tenant: TenantSummary; onClose: () => void }) {
  const [f, setF] = useState<{ enabled: boolean; languages: string[]; ready: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get<{ enabled: boolean; languages: string[]; ready: boolean }>(`/platform/tenants/${tenant.id}/transcription`).then(setF).catch((e) => setError(e instanceof ApiError ? e.message : tr('Failed to load')));
  }, [tenant.id]);

  async function save() {
    if (!f) return;
    if (!f.languages.length) return setError(tr('Choose at least one language'));
    setBusy(true); setError(null);
    try { await api.put(`/platform/tenants/${tenant.id}/transcription`, { enabled: f.enabled, languages: f.languages }); setSaved(true); } catch (e) { setError(e instanceof ApiError ? e.message : tr('Save failed')); } finally { setBusy(false); }
  }
  const toggle = (v: string) => f && (setSaved(false), setF({ ...f, languages: f.languages.includes(v) ? f.languages.filter((x) => x !== v) : [...f.languages, v] }));

  return (
    <Card title={tr('Live transcription: {name}', { name: tenant.name })}>
      {error && <Alert>{error}</Alert>}
      {saved && <Alert tone="success">{tr('Saved. Signed-in agents see the change after they reload.')}</Alert>}
      {!f ? <p className="hint">{tr('Loading…')}</p> : (
        <>
          {!f.ready && <Alert>{tr('The server has no speech-to-text key yet (DEEPGRAM_API_KEY), so nothing is transcribed.')}</Alert>}
          <div className="field"><label><input type="checkbox" checked={f.enabled} onChange={(e) => { setSaved(false); setF({ ...f, enabled: e.target.checked }); }} />{' '}{tr('Switched on for this company')}</label></div>
          <div className="field"><label>{tr('Languages spoken on calls')}</label>
            <div className="checks">{SPEECH_LANGUAGES.map((l) => <label key={l.value}><input type="checkbox" checked={f.languages.includes(l.value)} onChange={() => toggle(l.value)} /> {l.label}</label>)}</div>
          </div>
          <p className="hint">{tr('Each call uses two streams (agent and customer), billed by the speech-to-text provider per minute. Call audio is sent to that provider. Dialer keeps the text for 90 days, never the audio.')}</p>
          <div className="row"><Button busy={busy} onClick={save}>{tr('Save')}</Button><Button variant="secondary" onClick={onClose}>{tr('Close')}</Button></div>
        </>
      )}
    </Card>
  );
}
