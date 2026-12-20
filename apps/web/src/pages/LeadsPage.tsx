import { useCallback, useEffect, useMemo, useState } from 'react';
import { t } from '../i18n';
import { Alert, Badge, Button, Card, DataTable, PageHeader, SelectField, TextField, PAGE_SIZES } from '@dialer/ui';
import { api, CampaignView, LEAD_STATUSES, LeadImportResult, LeadPage, LeadView, saveBlob, UserView } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { errText, Notice } from '../components/kit';
import { selectColumn, useSelection } from '../components/selection';
import { LeadDetailPanel, LeadForm, statusLabel } from './LeadDetail';
import { fieldLabel, LeadFieldsAdmin, useLeadFields } from '../components/LeadFields';
import { SavedViews } from './SavedViews';

const ALL = { value: '', label: t('All') };
const tone = (s: string) => (s === 'converted' || s === 'interested' ? 'ok' : s === 'invalid_number' || s === 'not_interested' ? 'off' : undefined);

export function LeadsPage() {
  const { can } = useAuth();
  const manage = can('contacts:manage');
  const [filters, setFilters] = useState({ q: '', status: '', campaignId: '', archived: 'no' });
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(PAGE_SIZES[0]);
  const [data, setData] = useState<LeadPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [campaigns, setCampaigns] = useState<CampaignView[]>([]);
  const [agents, setAgents] = useState<UserView[]>([]);
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const [importing, setImporting] = useState(false);
  const [editingFields, setEditingFields] = useState(false);
  const sel = useSelection();

  const query = useMemo(() => {
    const p = new URLSearchParams({ page: String(page), pageSize: String(size), archived: filters.archived });
    if (filters.q.trim()) p.set('q', filters.q.trim());
    if (filters.status) p.set('status', filters.status);
    if (filters.campaignId) p.set('campaignId', filters.campaignId);
    return p.toString();
  }, [filters, page, size]);

  const load = useCallback(async () => {
    try { setData(await api.get<LeadPage>(`/leads?${query}`)); setError(null); } catch (e) { setError(errText(e, 'Failed to load leads')); }
  }, [query]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (can('campaigns:read')) api.get<CampaignView[]>('/campaigns').then(setCampaigns).catch(() => undefined);
    if (manage && can('users:read')) api.get<{ items: UserView[] }>('/users?limit=200').then((r) => setAgents(r.items.filter((u) => u.status === 'active'))).catch(() => undefined);
  }, [can, manage]);

  const change = (patch: Partial<typeof filters>) => { setFilters({ ...filters, ...patch }); setPage(1); sel.clear(); };
  const campaignOptions = [ALL, ...campaigns.map((c) => ({ value: c.id, label: c.name }))];

  async function exportCsv() {
    try {
      const p = new URLSearchParams(query); p.delete('page'); p.delete('pageSize');
      const { blob, filename } = await api.download('GET', `/leads/export?${p}`);
      saveBlob(blob, filename);
    } catch (e) { setError(errText(e, 'Export failed')); }
  }

  const done = () => { setOpen(null); sel.clear(); load(); };

  return (
    <>
      <PageHeader title={t('Leads')} actions={manage && (
        <div className="row">
          {can('tenant:manage') && <Button variant="secondary" onClick={() => setEditingFields((v) => !v)}>{editingFields ? t('Close fields') : t('Extra fields')}</Button>}
          <Button variant="secondary" onClick={() => setImporting((v) => !v)}>{importing ? t('Close import') : t('Import')}</Button>
          <Button onClick={() => setOpen(open === 'new' ? null : 'new')}>{open === 'new' ? t('Cancel') : t('New lead')}</Button>
        </div>
      )} />
      <Notice>{t('People you call, with the full history of every contact. A phone number can be in the list once. Archive a lead to hide it; only archived leads can be deleted.')}</Notice>
      {editingFields && <div style={{ marginBottom: 14 }}><LeadFieldsAdmin /></div>}
      {importing && <ImportCard campaigns={campaigns} onDone={() => { load(); }} />}
      {open === 'new' && <Card title={t('New lead')}><LeadForm canMove campaigns={campaigns} agents={agents} onSaved={done} onCancel={() => setOpen(null)} /></Card>}
      {open && open !== 'new' && <LeadDetailPanel id={open} manage={manage} campaigns={campaigns} agents={agents} onChanged={load} onClose={() => setOpen(null)} />}
      {error && <Alert>{error}</Alert>}
      <SavedViews page="leads" current={filters} onApply={(f) => change({ q: f.q ?? '', status: f.status ?? '', campaignId: f.campaignId ?? '', archived: f.archived ?? 'no' })} />
      <form className="inline-form list-bar" onSubmit={(e) => e.preventDefault()} style={{ marginBottom: 12 }}>
        <TextField label={t('Search')} type="search" value={filters.q} placeholder={t('Name, number, email')} onChange={(e) => change({ q: e.target.value })} />
        <SelectField label={t('Status')} value={filters.status} onChange={(e) => change({ status: e.target.value })} options={[ALL, ...LEAD_STATUSES.map((s) => ({ value: s, label: statusLabel(s) }))]} />
        <SelectField label={t('Campaign')} value={filters.campaignId} onChange={(e) => change({ campaignId: e.target.value })} options={campaignOptions} />
        <SelectField label={t('Show')} value={filters.archived} onChange={(e) => change({ archived: e.target.value })} options={[{ value: 'no', label: t('Active leads') }, { value: 'yes', label: t('Archived leads') }]} />
        <Button type="button" variant="secondary" onClick={exportCsv}>{t('Export CSV')}</Button>
      </form>
      {manage && sel.selected.size > 0 && <Allocate ids={[...sel.selected]} campaigns={campaigns} agents={agents} onDone={done} onClear={sel.clear} />}
      <DataTable
        paging={{ page, pageSize: size, total: data?.total ?? 0, onPage: setPage, onPageSize: setSize }}
        rows={data?.items ?? null}
        rowKey={(l) => l.id}
        empty={filters.q || filters.status || filters.campaignId ? t('No lead matches these filters.') : t('No leads yet. Add one or import a file.')}
        columns={[
          ...(manage ? [selectColumn<LeadView>(data?.items ?? null, (l) => l.id, sel)] : []),
          { key: 'name', header: t('Name'), render: (l) => <button type="button" className="link-btn" onClick={() => setOpen(l.id)}><strong>{l.name}</strong></button> },
          { key: 'phone', header: t('Phone'), render: (l) => l.phone },
          { key: 'status', header: t('Status'), render: (l) => <Badge tone={tone(l.status)}>{statusLabel(l.status)}</Badge> },
          { key: 'campaign', header: t('Campaign'), render: (l) => l.campaignName ?? '—' },
          { key: 'agent', header: t('Agent'), render: (l) => l.assignedUserName ?? '—' },
          { key: 'follow', header: t('Follow-up'), render: (l) => (l.nextFollowUpAt ? new Date(l.nextFollowUpAt).toLocaleString() : '—') },
        ]}
      />
    </>
  );
}

function Allocate({ ids, campaigns, agents, onDone, onClear }: { ids: string[]; campaigns: CampaignView[]; agents: UserView[]; onDone: () => void; onClear: () => void }) {
  const [campaignId, setCampaignId] = useState('');
  const [userId, setUserId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function apply() {
    if (!campaignId && !userId) return setError(t('Choose a campaign, an agent, or both'));
    setBusy(true);
    try {
      const body: Record<string, unknown> = { leadIds: ids };
      if (campaignId) body.campaignId = campaignId;
      if (userId) body.userId = userId;
      await api.post('/leads/allocate', body);
      onDone();
    } catch (e) { setError(errText(e, 'Could not give the leads')); } finally { setBusy(false); }
  }
  return (
    <div className="bulk-bar" style={{ marginBottom: 12 }}>
      <strong>{t('{length} selected', { length: ids.length })}</strong>
      <SelectField label={t('Campaign')} value={campaignId} onChange={(e) => setCampaignId(e.target.value)} options={[{ value: '', label: t('Keep as is') }, ...campaigns.filter((c) => c.status !== 'stopped').map((c) => ({ value: c.id, label: c.name }))]} />
      <SelectField label={t('Agent')} value={userId} onChange={(e) => setUserId(e.target.value)} options={[{ value: '', label: t('Keep as is') }, ...agents.map((u) => ({ value: u.id, label: u.displayName }))]} />
      <Button size="small" busy={busy} onClick={apply}>{t('Give leads')}</Button>
      <Button size="small" variant="secondary" onClick={onClear}>{t('Clear')}</Button>
      {error && <Alert>{error}</Alert>}
    </div>
  );
}

function ImportCard({ campaigns, onDone }: { campaigns: CampaignView[]; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [campaignId, setCampaignId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LeadImportResult | null>(null);
  const fields = useLeadFields().filter((f) => f.active);
  async function go() {
    if (!file) return setError(t('Choose a .csv or .xlsx file first'));
    setBusy(true); setError(null); setResult(null);
    try {
      setResult(await api.upload<LeadImportResult>('/leads/import', file, undefined, true, campaignId ? { campaignId } : {}));
      onDone();
    } catch (e) { setError(errText(e, 'Import failed')); } finally { setBusy(false); }
  }
  return (
    <Card title={t('Import leads')}>
      <p className="hint">{t('Columns: Name and Phone are required; Email, Company, Source and Remarks are optional. Up to 5000 rows in a .csv or .xlsx file. Numbers already in the list, repeated numbers and invalid rows are skipped and listed below.')}</p>
      {fields.length > 0 && <p className="hint">{t('Your extra fields can be columns too, headed: {names}. Write dates as day-month-year.', { names: fields.map(fieldLabel).join(', ') })}</p>}
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <input type="file" accept=".csv,.xlsx" aria-label={t('Lead file')} onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(null); }} />
        <SelectField label={t('Put them in campaign')} value={campaignId} onChange={(e) => setCampaignId(e.target.value)} options={[{ value: '', label: t('No campaign') }, ...campaigns.filter((c) => c.status !== 'stopped').map((c) => ({ value: c.id, label: c.name }))]} />
        <Button busy={busy} onClick={go}>{t('Import')}</Button>
      </div>
      {error && <Alert>{error}</Alert>}
      {result && (
        <div style={{ marginTop: 12 }}>
          <Alert tone="success">{t('{created} added · {duplicates} duplicate · {invalid} invalid · {total} rows in the file', { created: result.created, duplicates: result.duplicates, invalid: result.invalid, total: result.total })}</Alert>
          {result.errors.length > 0 && (
            <ul className="hint">{result.errors.map((x) => <li key={`${x.row}${x.reason}`}>{t('Row {row}: {reason}', { row: x.row, reason: x.reason })}</li>)}</ul>
          )}
        </div>
      )}
    </Card>
  );
}
