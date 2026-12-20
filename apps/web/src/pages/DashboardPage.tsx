import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Badge, Button, Card, DataTable, EmptyState, StatsCard } from '@dialer/ui';
import { AgentLiveView, api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import type { CallServerView, Paged, SoftphoneCallView } from '../api/types';
import { errText, statusTone } from '../components/kit';
import { ResultsOverview } from '../components/ResultsOverview';
import { AttentionStrip } from '../components/AttentionStrip';
import { t } from '../i18n';
import { usePreferences } from '../preferences/PreferencesContext';
import { applyDashboard, DashboardChooser, DashCard } from './dashboardLayout';

const ROLE_LABEL: Record<string, string> = {
  tenant_admin: t('Tenant Admin'), supervisor: t('Supervisor'), team_leader: t('Team Leader'), agent: t('Agent'), auditor: t('Auditor'), billing_admin: t('Billing Admin'),
};

/** Tenant home screen. Each card appears only when the signed-in user's permissions allow its data. */
export function DashboardPage() {
  const { me, can } = useAuth();
  const { prefs, save } = usePreferences();
  const [choosing, setChoosing] = useState(false);
  if (!me) return null;
  const cards = [can('calls:make'), can('master_data:read'), can('calls:read_all'), can('users:read')];
  const available: DashCard[] = [
    { id: 'results', title: t('Call results'), fixed: true, show: can('calls:make') || can('caller_import:manage') },
    { id: 'setup', title: t('Calling setup'), show: can('master_data:read') },
    { id: 'calls', title: can('calls:read_all') ? t('Latest calls') : t('My recent calls'), show: can('calls:make') },
    { id: 'live', title: t('Live agents'), show: can('calls:monitor') },
    { id: 'today', title: t('Last 24 hours'), show: can('calls:read_all') },
    { id: 'people', title: t('People'), show: can('users:read') },
  ].filter((c) => c.show);
  const layout = applyDashboard(available, prefs.dashboard);
  const shown = (id: string) => layout.visible.includes(id);
  return (
    <>
      <div className="topbar">
        <div>
          <h1 style={{ margin: 0 }}>{t('Welcome')}, {me.user.displayName}</h1>
          <div className="hint">{me.tenant.name} · {me.roles.map((r) => t(ROLE_LABEL[r] ?? r)).join(', ')}</div>
        </div>
        {available.length > 0 && <Button size="small" variant="secondary" onClick={() => setChoosing((c) => !c)}>{choosing ? t('Close') : t('Customise')}</Button>}
      </div>
      {choosing && <DashboardChooser cards={available} layout={layout} onSave={(d) => save({ dashboard: d })} />}
      <AttentionStrip />
      {shown('results') && (can('calls:make') || can('caller_import:manage')) && <ResultsOverview admin={can('caller_import:manage')} />}
      <div className="dash">
        {layout.order.map((id) => {
          if (!shown(id)) return null;
          switch (id) {
            case 'setup': return <SetupCard key={id} canImport={can('caller_import:manage')} />;
            case 'calls': return <MyCallsCard key={id} />;
            case 'live': return <LiveAgentsCard key={id} />;
            case 'today': return <TodayCard key={id} />;
            case 'people': return <PeopleCard key={id} />;
            default: return null;
          }
        })}
        {!cards.some(Boolean) && (
          <Card title={t('Your access')}><p className="hint" style={{ margin: 0 }}>{t('Your role (')}{me.roles.map((r) => ROLE_LABEL[r] ?? r).join(', ')}{t(') does not have working screens yet. Reports, audit log and billing arrive in a later release; ask your administrator if you need access to something else.')}</p></Card>
        )}
      </div>
    </>
  );
}

/** Checklist for administrators: what still blocks calls from being placed. */
function SetupCard({ canImport }: { canImport: boolean }) {
  const { can } = useAuth();
  const [data, setData] = useState<{ servers: CallServerView[]; lists: number; accounts: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    Promise.all([
      api.get<Paged<CallServerView>>('/call-servers?limit=200'), api.get<{ items: unknown[] }>('/call-lists').then((r) => r.items.length),
      can('call_servers:manage') ? api.get<{ items: unknown[] }>('/softphone-accounts').then((r) => r.items.length) : Promise.resolve(null),
    ]).then(([s, pr, accounts]) => setData({ servers: s.items, lists: pr, accounts })).catch((e) => setError(errText(e, 'Failed to load setup status')));
  }, [can]);
  if (error) return <Alert>{error}</Alert>;
  if (!data) return <Card title={t('Calling setup')}><EmptyState>{t('Loading…')}</EmptyState></Card>;
  const items = [
    { label: t('An active call server with its SIP address (IP or host)'), done: data.servers.some((s) => s.status === 'active' && !!s.host), to: '/call-servers', manage: can('call_servers:manage'), detail: t('{n} servers', { n: data.servers.length }) },
    { label: t('SIP accounts for your agents'), done: (data.accounts ?? 0) > 0, to: '/call-servers', manage: can('call_servers:manage'), detail: data.accounts === null ? t('Visible to administrators') : t('{n} accounts', { n: data.accounts }) },
    { label: t('A call list (Excel with call server IP, SIP ID, password, prefix, numbers)'), done: data.lists > 0, to: '/call-lists', manage: canImport, detail: t('{n} lists', { n: data.lists }) },
  ];
  const ready = items.every((i) => i.done);
  return (
    <Card title={t('Calling setup')} className="stack">
      {ready ? <Alert tone="success">{t('Setup is complete: agents can register their Softphone and dial.')}</Alert> : <p className="hint" style={{ margin: 0 }}>{t('Agents need the three items below. Providers and DIDs from the Excel import are kept for records but are not used to route calls.')}</p>}
      <div className="table-wrap"><table><tbody>
        {items.map((i) => (
          <tr key={i.label}>
            <td style={{ width: 90 }}><Badge tone={i.done ? 'ok' : 'off'}>{i.done ? t('done') : t('to do')}</Badge></td>
            <td>{i.label}<div className="hint">{i.detail}</div></td>
            <td><Link to={i.to}>{i.done || !i.manage ? t('View') : t('Set up')}</Link>{!i.done && !i.manage && <div className="hint">{t('Ask an administrator')}</div>}</td>
          </tr>
        ))}
      </tbody></table></div>
    </Card>
  );
}

function MyCallsCard() {
  const { can } = useAuth();
  const [calls, setCalls] = useState<SoftphoneCallView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.get<{ items: SoftphoneCallView[] }>('/softphone/calls?limit=5').then((r) => setCalls(r.items)).catch((e) => setError(errText(e, 'Failed to load calls')));
  }, []);
  return (
    <Card title={can('calls:read_all') ? t('Latest calls') : t('My recent calls')} className="stack">
      <div><Link to="/softphone"><Button>{t('Open softphone')}</Button></Link></div>
      {error ? <Alert>{error}</Alert> : (
        <DataTable paging={false} rows={calls} rowKey={(c) => c.id} empty={t('No calls yet.')}
          columns={[
            { key: 't', header: t('Started'), render: (c) => new Date(c.startedAt).toLocaleString() },
            { key: 'd', header: t('Dialled'), render: (c) => c.dialed },
            { key: 's', header: t('Status'), render: (c) => <Badge tone={statusTone(c.status === 'completed' ? 'active' : c.status)}>{t(c.status)}</Badge> },
          ]} />
      )}
    </Card>
  );
}

function TodayCard() {
  const [stats, setStats] = useState<{ byProcess: { id: string; name: string; total: number; byStatus: Record<string, number> }[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.get<{ byProcess: { id: string; name: string; total: number; byStatus: Record<string, number> }[] }>('/dialer/stats?days=1').then(setStats).catch((e) => setError(errText(e, 'Failed to load statistics')));
  }, []);
  if (error) return <Alert>{error}</Alert>;
  const total = stats?.byProcess.reduce((n, p) => n + p.total, 0) ?? 0;
  const failed = stats?.byProcess.reduce((n, p) => n + (p.byStatus.failed ?? 0) + (p.byStatus.uncertain ?? 0), 0) ?? 0;
  return (
    <Card title={t('Last 24 hours')} className="stack">
      <div className="stats">
        <StatsCard title={t('Calls placed')} value={stats ? total : '…'} highlight />
        <StatsCard title={t('Failed or uncertain')} value={stats ? failed : '…'} tone={failed ? 'off' : undefined} />
      </div>
      {stats && stats.byProcess.length > 0 && (
        <DataTable paging={false} rows={stats.byProcess} rowKey={(p) => p.id} columns={[{ key: 'n', header: t('Process'), render: (p) => p.name }, { key: 't', header: t('Calls'), render: (p) => p.total }]} />
      )}
    </Card>
  );
}

function PeopleCard() {
  const [n, setN] = useState<number | null>(null);
  useEffect(() => { api.get<Paged<unknown>>('/users?limit=1').then((r) => setN(r.total)).catch(() => setN(null)); }, []);
  return (
    <Card title={t('People')}>
      <p style={{ margin: 0 }}>{n === null ? '…' : n} {t('users in your company')} · <Link to="/users">{t('Users')}</Link> · <Link to="/teams">{t('Teams')}</Link></p>
    </Card>
  );
}

const AGENT_STATE: Record<string, string> = { available: t('Available'), ringing: t('Ringing'), in_call: t('In call'), after_call_work: t('After-call work'), break: t('On break'), offline: t('Offline') };

/** Who is working right now and what they are doing. Refreshes every few seconds. */
function LiveAgentsCard() {
  const [rows, setRows] = useState<AgentLiveView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const load = () => api.get<AgentLiveView[]>('/agent/live').then((r) => { setRows(r); setError(null); }).catch((e) => setError(errText(e, 'Failed to load the agents')));
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, []);
  const count = (s: string) => rows?.filter((r) => r.state === s).length ?? 0;
  return (
    <Card title={t('Live agents')}>
      {error && <Alert>{error}</Alert>}
      {rows === null ? <p className="hint">{t('Loading…')}</p> : rows.length === 0 ? <p className="hint" style={{ margin: 0 }}>{t('Nobody is logged in to the Agent Console.')}</p> : (
        <>
          <p className="hint" style={{ marginTop: 0 }}>{t('{w} working · {a} available · {c} on calls · {b} on break', { w: rows.length, a: count('available'), c: count('in_call') + count('ringing'), b: count('break') })}</p>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {rows.map((r) => <li key={r.userId}><strong>{r.displayName}</strong>{r.teamName ? ` (${r.teamName})` : ''} — <Badge tone={r.state === 'available' ? 'ok' : undefined}>{t(AGENT_STATE[r.state] ?? r.state)}</Badge> <span className="hint">{t('since')} {new Date(r.since).toLocaleTimeString()}</span></li>)}
          </ul>
        </>
      )}
    </Card>
  );
}
