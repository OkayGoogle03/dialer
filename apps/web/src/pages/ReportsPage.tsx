import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { Alert, Button, Card, PageHeader, SelectField, TextField, PAGE_SIZES, Pager } from '@dialer/ui';
import { api, CampaignView, DispositionView, saveBlob, TeamView, UserView } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { errText, Notice } from '../components/kit';
import { t as tr } from '../i18n';
import { plural } from '../i18n';
import { serverText } from '../i18n/serverText';
import { ReportSchedules } from '../components/ReportSchedules';
import { CallRateForm } from '../components/ReportSettingsForms';

interface Col { key: string; label: string; type?: 'text' | 'number' | 'duration' | 'datetime' | 'percent' }
interface ReportResult { key: string; title: string; from: string; to: string; columns: Col[]; rows: Record<string, unknown>[]; total: number; truncated: boolean }
interface CatalogEntry { key: string; title: string; description: string; filters: string[] }

interface Design { report: string; columns: string[]; days: number; campaignId?: string; userId?: string; teamId?: string; dispositionId?: string }
interface SavedDesign { id: string; name: string; design: Design; mine: boolean }
const csvText = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
const csvCell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

const ALL = { value: '', label: tr('All') };
const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() + 330 * 60_000 - n * 86_400_000).toISOString().slice(0, 10);
const hms = (s: number) => `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

function show(c: Col, v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (c.type === 'duration') return hms(Number(v));
  if (c.type === 'percent') return `${v}%`;
  if (c.type === 'datetime') return new Date(String(v)).toLocaleString();
  return String(v);
}

export function ReportsPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const key = params.get('r') ?? '';
  const [catalog, setCatalog] = useState<CatalogEntry[] | null>(null);
  const [f, setF] = useState({ from: daysAgo(6), to: istToday(), campaignId: '', userId: '', teamId: '', dispositionId: '', q: '' });
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(PAGE_SIZES[0]);
  const [data, setData] = useState<ReportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [campaigns, setCampaigns] = useState<CampaignView[]>([]);
  const [users, setUsers] = useState<UserView[]>([]);
  const [teams, setTeams] = useState<TeamView[]>([]);
  const [outcomes, setOutcomes] = useState<DispositionView[]>([]);
  // a designed report: the columns to show (null is all of them), the designs kept, and the one being named
  const [shown, setShown] = useState<string[] | null>(null);
  const [designs, setDesigns] = useState<SavedDesign[]>([]);
  const [designName, setDesignName] = useState('');
  const [designing, setDesigning] = useState(false);
  const pendingCols = useRef<string[] | null>(null);

  useEffect(() => {
    api.get<CatalogEntry[]>('/reports').then(setCatalog).catch((e) => setError(errText(e, 'Failed to load the reports')));
    api.get<CampaignView[]>('/campaigns').then(setCampaigns).catch(() => undefined);
    api.get<{ items: UserView[] }>('/users?limit=200').then((r) => setUsers(r.items)).catch(() => undefined);
    api.get<TeamView[]>('/teams').then(setTeams).catch(() => undefined);
    api.get<DispositionView[]>('/dispositions').then(setOutcomes).catch(() => undefined);
    api.get<SavedDesign[]>('/report-designs').then(setDesigns).catch(() => undefined);
  }, []);
  // choosing another report starts with all its columns, but opening a designed report brings its own
  useEffect(() => { setShown(pendingCols.current); pendingCols.current = null; }, [key]);

  const entry = catalog?.find((c) => c.key === key);
  const query = useMemo(() => {
    const p = new URLSearchParams({ from: f.from, to: f.to });
    for (const k of ['campaignId', 'userId', 'teamId', 'dispositionId', 'q'] as const) if (f[k].trim()) p.set(k, f[k].trim());
    return p.toString();
  }, [f]);

  const run = useCallback(async () => {
    if (!key) return;
    setLoading(true);
    try { setData(await api.get<ReportResult>(`/reports/${key}?${query}`)); setError(null); setPage(1); } catch (e) { setData(null); setError(errText(e, 'Could not run the report')); } finally { setLoading(false); }
  }, [key, query]);
  useEffect(() => { const t = setTimeout(run, f.q ? 300 : 0); return () => clearTimeout(t); }, [run, f.q]);

  // a printed or saved-as-PDF report has every row, not just the page on the screen
  useEffect(() => { const done = () => setPrinting(false); window.addEventListener('afterprint', done); return () => window.removeEventListener('afterprint', done); }, []);
  function printAll() { setPrinting(true); setTimeout(() => window.print(), 150); }

  function applyDesign(d: SavedDesign) {
    pendingCols.current = d.design.columns;
    setShown(d.design.columns);
    setF({ ...f, from: daysAgo(d.design.days - 1), to: istToday(), campaignId: d.design.campaignId ?? '', userId: d.design.userId ?? '', teamId: d.design.teamId ?? '', dispositionId: d.design.dispositionId ?? '', q: '' });
    if (d.design.report !== key) setParams({ r: d.design.report });
    else pendingCols.current = null;
  }
  async function saveDesign() {
    if (!data || !designName.trim()) return;
    const cols = (shown ?? data.columns.map((c) => c.key)).filter((k) => data.columns.some((c) => c.key === k));
    const days = Math.max(1, Math.min(366, Math.round((Date.parse(`${f.to}T00:00:00Z`) - Date.parse(`${f.from}T00:00:00Z`)) / 86_400_000) + 1));
    const design: Design = { report: key, columns: cols, days, ...Object.fromEntries((['campaignId', 'userId', 'teamId', 'dispositionId'] as const).filter((k) => f[k]).map((k) => [k, f[k]])) };
    try { const d = await api.post<SavedDesign>('/report-designs', { name: designName, design }); setDesigns([...designs, d].sort((a, b) => a.name.localeCompare(b.name))); setDesignName(''); setDesigning(false); setError(null); } catch (e) { setError(errText(e, 'Could not save the design')); }
  }
  async function removeDesign(d: SavedDesign) {
    try { await api.delete(`/report-designs/${d.id}`); setDesigns(designs.filter((x) => x.id !== d.id)); } catch (e) { setError(errText(e, 'Could not remove the design')); }
  }
  /** Only the columns on the screen, as the server cannot know which ones a person hid. */
  function downloadShown() {
    if (!data) return;
    const cols = data.columns.filter((c) => !shown || shown.includes(c.key));
    const text = [cols.map((c) => csvCell(csvText(c.label))).join(','), ...data.rows.map((r) => cols.map((c) => csvCell(csvText(show(c, r[c.key]) === '—' ? '' : show(c, r[c.key])))).join(','))].join('\r\n');
    saveBlob(new Blob([`\uFEFF${text}\r\n`], { type: 'text/csv;charset=utf-8' }), `${key}_${data.from}_${data.to}.csv`);
  }
  async function download(format: 'csv' | 'xlsx') {
    try { const { blob, filename } = await api.download('GET', `/reports/${key}/export?format=${format}&${query}`); saveBlob(blob, filename); } catch (e) { setError(errText(e, 'Export failed')); }
  }

  if (catalog && !entry) return <Navigate to={`/reports?r=${catalog[0]?.key ?? ''}`} replace />;
  const has = (k: string) => entry?.filters.includes(k);
  const rows = printing ? (data?.rows ?? []) : data?.rows.slice((page - 1) * size, page * size) ?? [];
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  return (
    <>
      <PageHeader title={entry ? serverText(entry.title) : tr('Reports')} actions={data && (
        <div className="row no-print">
          {can('reports:export') && <Button variant="secondary" onClick={() => (shown ? downloadShown() : void download('csv'))}>{tr('CSV')}</Button>}
          {can('reports:export') && !shown && <Button variant="secondary" onClick={() => download('xlsx')}>{tr('Excel')}</Button>}
          <Button variant="secondary" onClick={printAll}>{tr('PDF / Print')}</Button>
        </div>
      )} />
      {entry && <Notice>{tr('{description} Days are India time.', { description: serverText(entry.description) })}</Notice>}
      <Card className="no-print">
        <div className="inline-form">
          <TextField label={tr('From')} type="date" value={f.from} max={f.to} onChange={set('from')} />
          <TextField label={tr('To date')} type="date" value={f.to} min={f.from} onChange={set('to')} />
          {has('campaignId') && <SelectField label={tr('Campaign')} value={f.campaignId} onChange={set('campaignId')} options={[ALL, ...campaigns.map((c) => ({ value: c.id, label: c.name }))]} />}
          {has('teamId') && teams.length > 0 && <SelectField label={tr('Team')} value={f.teamId} onChange={set('teamId')} options={[ALL, ...teams.map((t) => ({ value: t.id, label: t.name }))]} />}
          {has('userId') && users.length > 0 && <SelectField label={tr('Agent')} value={f.userId} onChange={set('userId')} options={[ALL, ...users.map((u) => ({ value: u.id, label: u.displayName }))]} />}
          {has('dispositionId') && <SelectField label={tr('Call outcome')} value={f.dispositionId} onChange={set('dispositionId')} options={[ALL, ...outcomes.map((d) => ({ value: d.id, label: d.name }))]} />}
          <TextField label={tr('Search')} type="search" value={f.q} placeholder={tr('Any word in the rows')} onChange={set('q')} />
        </div>
        <div className="row" style={{ marginTop: 6 }}>
          {[[tr('Today'), 0], [tr('Last 7 days'), 6], [tr('Last 30 days'), 29]].map(([label, n]) => <Button key={label as string} size="small" variant="secondary" onClick={() => setF({ ...f, from: daysAgo(n as number), to: istToday() })}>{label}</Button>)}
        </div>
      </Card>
      {key === 'call-cost' && can('tenant:manage') && <Card className="no-print"><CallRateForm onSaved={() => void run()} /></Card>}
      {data && (
        <Card className="no-print stack">
          <details>
            <summary>{tr('Design this report: choose the columns, then keep it under a name')}</summary>
            <div className="stack" style={{ marginTop: 8 }}>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                {data.columns.map((c) => (
                  <label key={c.key} className="choice"><input type="checkbox" checked={!shown || shown.includes(c.key)} onChange={(e) => {
                    const now = shown ?? data.columns.map((x) => x.key);
                    const next = e.target.checked ? data.columns.map((x) => x.key).filter((k) => k === c.key || now.includes(k)) : now.filter((k) => k !== c.key);
                    setShown(next.length === 0 ? now : next.length === data.columns.length ? null : next);
                  }} /> {serverText(c.label)}</label>
                ))}
              </div>
              {designing ? (
                <div className="inline-form">
                  <TextField label={tr('Name')} value={designName} maxLength={80} onChange={(e) => setDesignName(e.target.value)} />
                  <Button disabled={!designName.trim()} onClick={() => void saveDesign()}>{tr('Save design')}</Button>
                  <Button variant="secondary" onClick={() => setDesigning(false)}>{tr('Cancel')}</Button>
                </div>
              ) : <div className="row"><Button variant="secondary" onClick={() => setDesigning(true)}>{tr('Keep this design')}</Button></div>}
              <p className="hint" style={{ margin: 0 }}>{tr('A design keeps the report, its columns, the filters and the length of the period (not the dates, so it is always up to date).')}{shown ? tr(' Excel is not offered while columns are hidden; CSV gives the columns shown.') : ''}</p>
            </div>
          </details>
        </Card>
      )}
      {designs.length > 0 && (
        <Card title={tr('Designed reports')} className="no-print">
          <ul className="mon-list">
            {designs.map((d) => <li key={d.id}><span><button type="button" className="link-btn" onClick={() => applyDesign(d)}><strong>{d.name}</strong></button><span className="hint"> · {serverText(catalog?.find((c) => c.key === d.design.report)?.title ?? '') || d.design.report}{' '}{tr('· last')}{' '}{d.design.days}{' '}{tr('day')}{plural(d.design.days)}</span></span>
              {(d.mine || can('tenant:manage')) && <Button size="small" variant="danger" onClick={() => void removeDesign(d)}>{tr('Remove')}</Button>}</li>)}
          </ul>
        </Card>
      )}
      {error && <Alert>{error}</Alert>}
      {loading && !data && <p className="hint">{tr('Loading…')}</p>}
      {data && (
        <>
          <p className="hint">{serverText(data.title)}: {data.from}{' '}{tr('to')}{' '}{data.to} · {data.total}{' '}{tr('row')}{plural(data.total)}{data.truncated ? tr(' (the first 5000 are shown; narrow the dates)') : ''}</p>
          <div className={data.rows.length > PAGE_SIZES[0] ? 'table-wrap tall' : 'table-wrap'}>
            <table>
              <thead><tr>{data.columns.filter((c) => !shown || shown.includes(c.key)).map((c) => <th key={c.key} style={{ textAlign: c.type === 'text' || !c.type || c.type === 'datetime' ? 'left' : 'right' }}>{serverText(c.label)}</th>)}</tr></thead>
              <tbody>
                {rows.length === 0 ? <tr><td colSpan={data.columns.length} className="empty">{tr('Nothing in this period.')}</td></tr> : rows.map((r, i) => (
                  <tr key={i}>{data.columns.filter((c) => !shown || shown.includes(c.key)).map((c) => <td key={c.key} style={{ textAlign: c.type === 'text' || !c.type || c.type === 'datetime' ? 'left' : 'right' }}>{show(c, r[c.key])}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={page} pageSize={size} total={data.rows.length} onPage={setPage} onPageSize={setSize} />
        </>
      )}
      {can('reports:export') && <ReportSchedules reportKey={key} filters={{ campaignId: f.campaignId, userId: f.userId, teamId: f.teamId }} titles={Object.fromEntries((catalog ?? []).map((c) => [c.key, c.title]))} />}
    </>
  );
}
