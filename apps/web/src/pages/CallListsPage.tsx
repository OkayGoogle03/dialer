import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, DataTable, PageHeader, SelectField, TextField, confirmDialog, PAGE_SIZES } from '@dialer/ui';
import { api, saveBlob } from '../api/client';
import type { UserView } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import type { CallListSummary, Paged } from '../api/types';
import { errText, Notice } from '../components/kit';
import { CallListRows, Counts, exportList, useListItems } from '../components/CallListRows';
import { BulkBar, selectColumn, useSelection } from '../components/selection';
import { t as tr } from '../i18n';

interface ImportResult { id: string; total: number; valid: number; invalid: number; createdServers: number; errors: { row: number; message: string }[] }

/** Managers upload the Excel (Call Server IP, SIP ID, SIP ID Password, Prefix, Phone Number) for an agent and watch the results live. */
export function CallListsPage() {
  const { me } = useAuth();
  const [lists, setLists] = useState<CallListSummary[] | null>(null);
  const [agents, setAgents] = useState<UserView[]>([]);
  const [agent, setAgent] = useState('');
  const [name, setName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const sel = useSelection();
  const [bulkBusy, setBulkBusy] = useState(false);

  async function deleteSelected() {
    const ids = [...sel.selected];
    if (!(await confirmDialog({ title: tr('Delete {length} call list(s)?', { length: ids.length }), message: tr('Their results are deleted too. This cannot be undone.'), confirmLabel: tr('Delete'), danger: true }))) return;
    setBulkBusy(true); setError(null);
    try {
      await api.post('/call-lists/delete', { ids });
      if (open && ids.includes(open)) setOpen(null);
      sel.clear(); await load();
    } catch (e) { setError(errText(e, 'Delete failed')); } finally { setBulkBusy(false); }
  }

  const load = useCallback(async () => { try { setLists((await api.get<{ items: CallListSummary[] }>('/call-lists')).items); } catch (e) { setError(errText(e, 'Failed to load lists')); } }, []);
  useEffect(() => { void load(); const t = setInterval(() => void load(), 5000); return () => clearInterval(t); }, [load]);
  useEffect(() => { api.get<Paged<UserView>>('/users?limit=200').then((r) => { setAgents(r.items.filter((u) => u.status === 'active')); setAgent((a) => a || me?.user.id || ''); }).catch(() => undefined); }, [me]);

  async function submit() {
    if (!file) return;
    setBusy(true); setError(null); setResult(null);
    try {
      const qs = new URLSearchParams({ ...(agent ? { userId: agent } : {}), ...(name.trim() ? { name: name.trim() } : {}) }).toString();
      const r = await api.upload<ImportResult>(`/call-lists/import${qs ? `?${qs}` : ''}`, file);
      setResult(r); setFile(null); setName(''); setOpen(r.id); await load();
    } catch (e) { setError(errText(e, 'Import failed')); } finally { setBusy(false); }
  }

  return (
    <>
      <PageHeader title={tr('Call Lists')} />
      <Notice>{tr('Upload an Excel with')}{' '}<strong>Call Server IP, SIP ID, SIP ID Password, Prefix, Phone Number</strong>{' '}{tr('and optionally')}{' '}<strong>Process Name</strong>{' '}{tr('and')}{' '}<strong>Service Provider</strong>{tr('. The call server (by IP) and the agent\'s SIP account are created or updated automatically, and each row becomes a call the agent dials from the Softphone with the prefix applied. Results update live and can be exported to Excel.')}</Notice>
      {error && <Alert>{error}</Alert>}
      <Card title={tr('Upload')} className="stack">
        <div className="inline-form">
          <SelectField label={tr('Agent (softphone user)')} value={agent} onChange={(e) => setAgent(e.target.value)} options={agents.map((u) => ({ value: u.id, label: `${u.displayName} (${u.email})` }))} />
          <TextField label={tr('List name (optional)')} value={name} onChange={(e) => setName(e.target.value)} />
          <div className="field"><label>{tr('Excel file (.xlsx)')}<input type="file" accept=".xlsx" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label></div>
          <div className="row inline-actions">
            <Button busy={busy} disabled={!file || !agent} onClick={submit}>{tr('Upload and import')}</Button>
            <Button variant="secondary" onClick={() => api.download('GET', '/call-lists/template').then(({ blob, filename }) => saveBlob(blob, filename)).catch((e) => setError(errText(e, 'Download failed')))}>{tr('Download template')}</Button>
          </div>
        </div>
        {result && (
          <Alert tone={result.invalid ? 'error' : 'success'}>{tr('Imported')}{' '}{result.valid}{' '}{tr('of')}{' '}{result.total}{' '}{tr('rows')}{result.createdServers ? ', ' + tr('{createdServers} new call server(s)', { createdServers: result.createdServers }) : ''}.{result.invalid ? ' ' + tr('{invalid} invalid:', { invalid: result.invalid }) : ''}
            {result.errors.slice(0, 5).map((e) => <div key={e.row}>{tr('Row {row}: {message}', { row: e.row, message: e.message })}</div>)}
          </Alert>
        )}
      </Card>
      <Card title={tr('Lists')} className="stack">
        <BulkBar count={sel.selected.size} noun="list" busy={bulkBusy} onDelete={deleteSelected} onClear={sel.clear} />
        <DataTable rows={lists} rowKey={(l) => l.id} empty={tr('No call lists yet.')}
          columns={[
            selectColumn(lists, (l: CallListSummary) => l.id, sel),
            { key: 'n', header: tr('List'), render: (l) => <><strong>{l.name}</strong><div className="hint">{new Date(l.createdAt).toLocaleString()}</div></> },
            { key: 'pn', header: tr('Process'), render: (l) => (l.processNames.length ? l.processNames.join(', ') : '—') },
            { key: 'a', header: tr('Agent'), render: (l) => l.agentName },
            { key: 's', header: tr('Status'), render: (l) => <Counts counts={l.counts} /> },
            { key: 'x', header: '', render: (l) => (
              <div className="row">
                <Button size="small" variant="secondary" onClick={() => setOpen(open === l.id ? null : l.id)}>{open === l.id ? tr('Hide') : tr('View')}</Button>
                <Button size="small" variant="secondary" onClick={() => exportList(l.id, setError)}>{tr('Export Excel')}</Button>
                <Button size="small" variant="danger" onClick={async () => { if (await confirmDialog({ title: tr('Delete call list?'), message: tr('"{name}" and its results are deleted.', { name: l.name }), confirmLabel: tr('Delete'), danger: true })) await api.delete(`/call-lists/${l.id}`).then(() => { if (open === l.id) setOpen(null); return load(); }).catch((e) => setError(errText(e, 'Delete failed'))); }}>{tr('Delete')}</Button>
              </div>
            ) },
          ]} />
      </Card>
      {open && <Rows id={open} />}
    </>
  );
}

function Rows({ id }: { id: string }) {
  const [kick, setKick] = useState(0);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(PAGE_SIZES[0]);
  const { data, error } = useListItems(id, kick, size, (page - 1) * size);
  const total = Object.values(data?.counts ?? {}).reduce((n, c) => n + c, 0);
  const sel = useSelection();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { sel.clear(); setMsg(null); setPage(1); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  async function deleteSelected() {
    const ids = [...sel.selected];
    if (!(await confirmDialog({ title: tr('Delete {length} row(s)?', { length: ids.length }), message: tr('They are removed from this list. This cannot be undone.'), confirmLabel: tr('Delete'), danger: true }))) return;
    setBusy(true); setMsg(null);
    try {
      const r = await api.post<{ deleted: number; skipped: number }>(`/call-lists/${id}/items/delete`, { ids });
      setMsg(tr('Deleted {deleted} row(s){n}.', { deleted: r.deleted, n: r.skipped ? `; ${r.skipped} skipped because they are being called now` : '' }));
      sel.clear(); setKick((k) => k + 1);
    } catch (e) { setMsg(errText(e, 'Delete failed')); } finally { setBusy(false); }
  }
  return (
    <Card title={tr('Rows (live)')} className="stack">
      <BulkBar count={sel.selected.size} noun="row" busy={busy} onDelete={deleteSelected} onClear={sel.clear} />
      {msg && <Alert tone="success">{msg}</Alert>}
      <CallListRows items={data?.items ?? null} error={error} selection={sel} paging={{ page, pageSize: size, total, onPage: setPage, onPageSize: setSize }} />
    </Card>
  );
}
