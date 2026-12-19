import { FormEvent, useCallback, useEffect, useState } from 'react';
import { t } from '../i18n';
import { plural } from '../i18n';
import { useSearchParams } from 'react-router-dom';
import { Alert, Badge, Button, Card, DataTable, PageHeader, TextField, confirmDialog } from '@dialer/ui';
import { api, DncHistoryEntry, DncImportResult, DncPage as DncList, Eligibility, saveBlob } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { errText, Notice } from '../components/kit';

const TABS = [{ key: 'numbers', label: t('Numbers') }, { key: 'history', label: t('History') }] as const;
const ACTION: Record<string, string> = { added: t('Added'), removed: t('Removed'), blocked_call: t('Call refused') };
const SOURCE: Record<string, string> = { manual: t('Added by hand'), import: t('Imported'), opt_out: t('Customer opt-out') };

export function DncPage() {
  const { can } = useAuth();
  const manage = can('contacts:manage');
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'history' ? 'history' : 'numbers';
  return (
    <>
      <PageHeader title={t('Do Not Call')} />
      <Notice>{t('Numbers on this list can never be called: the server refuses the call, whichever screen it comes from, and notes the attempt in the history. A customer who withdraws consent to be called is added here automatically.')}</Notice>
      <CheckNumber />
      <div className="seg page-tabs" role="group" aria-label={t('Do Not Call sections')}>
        {TABS.map((t) => <button key={t.key} type="button" aria-pressed={tab === t.key} onClick={() => setParams(t.key === 'numbers' ? {} : { tab: t.key }, { replace: true })}>{t.label}</button>)}
      </div>
      {tab === 'numbers' ? <Numbers manage={manage} /> : <History />}
    </>
  );
}

function CheckNumber() {
  const [phone, setPhone] = useState('');
  const [res, setRes] = useState<Eligibility | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function check(e: FormEvent) {
    e.preventDefault();
    if (!phone.trim()) return;
    try { setRes(await api.post<Eligibility>('/dnc/check', { phone })); setError(null); } catch (err) { setError(errText(err, 'Could not check the number')); }
  }
  return (
    <Card title={t('Check a number')}>
      <form className="inline-form" onSubmit={check}>
        <TextField label={t('Phone number')} value={phone} onChange={(e) => { setPhone(e.target.value); setRes(null); }} autoComplete="off" />
        <Button>{t('Check')}</Button>
      </form>
      {error && <Alert>{error}</Alert>}
      {res && (res.callable
        ? <Alert tone="success">{res.phone ?? phone}{' '}{t('may be called.')}{res.reasons[0] ? ` ${res.reasons[0]}.` : ''}</Alert>
        : <Alert>{res.phone}{' '}{t('must not be called:')}{' '}{res.reasons.join(', ')}.</Alert>)}
    </Card>
  );
}

function Numbers({ manage }: { manage: boolean }) {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<DncList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<'add' | 'import' | null>(null);

  const load = useCallback(async () => {
    try { setData(await api.get<DncList>(`/dnc?page=${page}&q=${encodeURIComponent(q.trim())}`)); setError(null); } catch (e) { setError(errText(e, 'Failed to load the list')); }
  }, [page, q]);
  useEffect(() => { load(); }, [load]);

  async function remove(id: string, phone: string) {
    if (!(await confirmDialog({ title: t('Remove from the list?'), message: t('{phone} can be called again. The removal is kept in the history.', { phone }), confirmLabel: t('Remove'), danger: true }))) return;
    try { await api.delete(`/dnc/${id}`); await load(); } catch (e) { setError(errText(e, 'Remove failed')); }
  }
  async function exportCsv() {
    try { const { blob, filename } = await api.download('GET', `/dnc/export?q=${encodeURIComponent(q.trim())}`); saveBlob(blob, filename); } catch (e) { setError(errText(e, 'Export failed')); }
  }
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <>
      <div className="row" style={{ margin: '12px 0' }}>
        {manage && <Button onClick={() => setPanel(panel === 'add' ? null : 'add')}>{panel === 'add' ? t('Close') : t('Add a number')}</Button>}
        {manage && <Button variant="secondary" onClick={() => setPanel(panel === 'import' ? null : 'import')}>{panel === 'import' ? t('Close import') : t('Import a list')}</Button>}
        {manage && <Button variant="secondary" onClick={exportCsv}>{t('Export CSV')}</Button>}
      </div>
      {panel === 'add' && <AddNumber onDone={() => { setPanel(null); load(); }} />}
      {panel === 'import' && <ImportList onDone={load} />}
      {error && <Alert>{error}</Alert>}
      <form className="inline-form" onSubmit={(e) => e.preventDefault()} style={{ marginBottom: 12 }}>
        <TextField label={t('Search')} type="search" value={q} placeholder={t('Number or reason')} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
      </form>
      <DataTable
        rows={data?.items ?? null}
        rowKey={(d) => d.id}
        empty={q ? t('No number matches.') : t('The list is empty.')}
        columns={[
          { key: 'p', header: t('Number'), render: (d) => <strong>{d.phone}</strong> },
          { key: 'r', header: t('Reason'), render: (d) => d.reason ?? '—' },
          { key: 's', header: t('Source'), render: (d) => <Badge>{SOURCE[d.source] ?? d.source}</Badge> },
          { key: 'b', header: t('Added by'), render: (d) => d.addedByName ?? '—' },
          { key: 'd', header: t('Added on'), render: (d) => new Date(d.createdAt).toLocaleString() },
          { key: 'a', header: '', render: (d) => manage && <Button size="small" variant="danger" onClick={() => remove(d.id, d.phone)}>{t('Remove')}</Button> },
        ]}
      />
      {data && data.total > 0 && (
        <div className="row" style={{ marginTop: 12, justifyContent: 'space-between' }}>
          <span className="hint">{data.total}{' '}{t('number')}{plural(data.total)}{' '}{t('· page')}{' '}{page}{' '}{t('of')}{' '}{pages}</span>
          <div className="row">
            <Button size="small" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t('Previous')}</Button>
            <Button size="small" variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>{t('Next')}</Button>
          </div>
        </div>
      )}
    </>
  );
}

function AddNumber({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ phone: '', reason: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!f.phone.trim()) return setError(t('Enter the phone number'));
    setBusy(true); setError(null);
    try { await api.post('/dnc', { phone: f.phone, ...(f.reason.trim() ? { reason: f.reason.trim() } : {}) }); onDone(); } catch (err) { setError(errText(err, 'Could not add the number')); } finally { setBusy(false); }
  }
  return (
    <Card title={t('Add a number')}>
      <form onSubmit={submit} noValidate style={{ maxWidth: 420 }}>
        {error && <Alert>{error}</Alert>}
        <TextField label={t('Phone number *')} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} autoComplete="off" />
        <TextField label={t('Reason')} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} autoComplete="off" />
        <Button busy={busy}>{t('Add to the list')}</Button>
      </form>
    </Card>
  );
}

function ImportList({ onDone }: { onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DncImportResult | null>(null);
  async function go() {
    if (!file) return setError(t('Choose a .csv or .txt file first'));
    setBusy(true); setError(null); setResult(null);
    try { setResult(await api.upload<DncImportResult>('/dnc/import', file)); onDone(); } catch (e) { setError(errText(e, 'Import failed')); } finally { setBusy(false); }
  }
  return (
    <Card title={t('Import a list')}>
      <p className="hint">{t('One number per line, or a CSV with a Phone column and an optional Reason column. Up to 20,000 numbers. Repeats and numbers already listed are skipped.')}</p>
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <input type="file" accept=".csv,.txt" aria-label={t('Do Not Call file')} onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(null); }} />
        <Button busy={busy} onClick={go}>{t('Import')}</Button>
      </div>
      {error && <Alert>{error}</Alert>}
      {result && (
        <div style={{ marginTop: 12 }}>
          <Alert tone="success">{t('{added} added · {duplicates} already listed or repeated · {invalid} invalid · {total} in the file', { added: result.added, duplicates: result.duplicates, invalid: result.invalid, total: result.total })}</Alert>
          {result.errors.length > 0 && <ul className="hint">{result.errors.map((x) => <li key={`${x.row}${x.reason}`}>{t('Row {row}: {reason}', { row: x.row, reason: x.reason })}</li>)}</ul>}
        </div>
      )}
    </Card>
  );
}

function History() {
  const [phone, setPhone] = useState('');
  const [data, setData] = useState<{ items: DncHistoryEntry[]; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.get<{ items: DncHistoryEntry[]; total: number }>(`/dnc/history?phone=${encodeURIComponent(phone.trim())}`).then((d) => { setData(d); setError(null); }).catch((e) => setError(errText(e, 'Failed to load the history')));
  }, [phone]);
  return (
    <>
      <form className="inline-form" onSubmit={(e) => e.preventDefault()} style={{ margin: '12px 0' }}>
        <TextField label={t('Show one number')} type="search" value={phone} placeholder={t('Leave empty for all')} onChange={(e) => setPhone(e.target.value)} />
      </form>
      {error && <Alert>{error}</Alert>}
      <DataTable
        rows={data?.items ?? null}
        rowKey={(h) => h.id}
        empty={t('Nothing yet.')}
        columns={[
          { key: 't', header: t('When'), render: (h) => new Date(h.createdAt).toLocaleString() },
          { key: 'p', header: t('Number'), render: (h) => h.phone },
          { key: 'a', header: t('What happened'), render: (h) => <Badge tone={h.action === 'blocked_call' ? 'off' : undefined}>{ACTION[h.action] ?? h.action}</Badge> },
          { key: 'u', header: t('By'), render: (h) => h.userName ?? '—' },
          { key: 'd', header: t('Detail'), render: (h) => h.detail ?? '—' },
        ]}
      />
      {data && data.total > 50 && <p className="hint">{t('Showing the latest 50 of {total}. Search a number to see its own history.', { total: data.total })}</p>}
    </>
  );
}
