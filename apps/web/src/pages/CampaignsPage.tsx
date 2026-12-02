import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Badge, Button, Card, DataTable, PageHeader, SelectField, TextField, confirmDialog } from '@dialer/ui';
import { api, CAMPAIGN_TYPES, CampaignDetail, CampaignQueue, CampaignView, DispositionView, LEAD_STATUSES, TeamView, UserView } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { errText, Notice } from '../components/kit';
import { statusLabel } from './LeadDetail';

const TABS = [{ key: 'campaigns', label: 'Campaigns' }, { key: 'dispositions', label: 'Call outcomes' }] as const;
const TYPE_HELP: Record<string, string> = {
  manual: 'Agents dial by hand', preview: 'Agent sees the lead, then chooses to call', progressive: 'Next call starts when an agent is free',
  inbound: 'Customers call in', blended: 'Inbound and outbound together', predictive: 'Several calls per free agent (needs separate approval)',
};
const typeLabel = (t: string) => t.replace(/^./, (c) => c.toUpperCase());
const tone = (s: string) => (s === 'active' ? 'ok' : s === 'stopped' ? 'off' : undefined);
const toLocal = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() - new Date(iso).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '');

export function CampaignsPage() {
  const { can } = useAuth();
  const manage = can('campaigns:manage');
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'dispositions' ? 'dispositions' : 'campaigns';
  return (
    <>
      <PageHeader title="Campaigns" />
      <div className="seg page-tabs" role="group" aria-label="Campaign sections">
        {TABS.map((t) => <button key={t.key} type="button" aria-pressed={tab === t.key} onClick={() => setParams(t.key === 'campaigns' ? {} : { tab: t.key }, { replace: true })}>{t.label}</button>)}
      </div>
      {tab === 'campaigns' ? <CampaignList manage={manage} /> : <Dispositions manage={manage} />}
    </>
  );
}

function CampaignList({ manage }: { manage: boolean }) {
  const [rows, setRows] = useState<CampaignView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<CampaignDetail | 'new' | null>(null);
  const [assign, setAssign] = useState<CampaignDetail | null>(null);
  const [queue, setQueue] = useState<{ name: string; q: CampaignQueue } | null>(null);

  const load = useCallback(async () => {
    try { setRows(await api.get<CampaignView[]>('/campaigns')); setError(null); } catch (e) { setError(errText(e, 'Failed to load campaigns')); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function open(c: CampaignView, what: 'edit' | 'assign') {
    try {
      const d = await api.get<CampaignDetail>(`/campaigns/${c.id}`);
      if (what === 'edit') { setForm(d); setAssign(null); } else { setAssign(d); setForm(null); }
    } catch (e) { setError(errText(e, 'Failed to open the campaign')); }
  }

  async function showQueue(c: CampaignView) {
    try { setQueue({ name: c.name, q: await api.get<CampaignQueue>(`/campaigns/${c.id}/queue`) }); setError(null); } catch (e) { setError(errText(e, 'Failed to load the queue')); }
  }

  async function act(c: CampaignView, verb: 'activate' | 'pause' | 'stop') {
    if (verb === 'stop' && !(await confirmDialog({ title: 'Stop this campaign?', message: `"${c.name}" is finished and cannot be started again.`, confirmLabel: 'Stop campaign', danger: true }))) return;
    try { await api.post(`/campaigns/${c.id}/${verb}`); await load(); } catch (e) { setError(errText(e, 'Could not change the campaign')); }
  }

  async function remove(c: CampaignView) {
    if (!(await confirmDialog({ title: 'Delete campaign?', message: `"${c.name}" is deleted. Its leads are kept and leave the campaign.`, confirmLabel: 'Delete', danger: true }))) return;
    try { await api.delete(`/campaigns/${c.id}`); await load(); } catch (e) { setError(errText(e, 'Delete failed')); }
  }

  return (
    <>
      <Notice>A campaign is a calling job: who is called, by whom, when, and what the agent says. Start it when agents are assigned. A stopped campaign is finished.</Notice>
      {manage && <div className="row" style={{ marginBottom: 12 }}><Button onClick={() => { setForm(form ? null : 'new'); setAssign(null); }}>{form ? 'Close' : 'New campaign'}</Button></div>}
      {form && <CampaignForm campaign={form === 'new' ? undefined : form} onSaved={() => { setForm(null); load(); }} onCancel={() => setForm(null)} />}
      {queue && <QueueCard name={queue.name} q={queue.q} onClose={() => setQueue(null)} />}
      {assign && <Assignments campaign={assign} onDone={() => { setAssign(null); load(); }} />}
      {error && <Alert>{error}</Alert>}
      <DataTable
        rows={rows}
        rowKey={(c) => c.id}
        empty="No campaigns yet."
        columns={[
          { key: 'name', header: 'Campaign', render: (c) => <><strong>{c.name}</strong><div className="hint">{TYPE_HELP[c.type]}</div></> },
          { key: 'type', header: 'Type', render: (c) => typeLabel(c.type) },
          { key: 'status', header: 'Status', render: (c) => <Badge tone={tone(c.status)}>{statusLabel(c.status)}</Badge> },
          { key: 'leads', header: 'Leads', render: (c) => c.leadCount },
          { key: 'who', header: 'Agents / teams', render: (c) => `${c.agentCount} / ${c.teamCount}` },
          { key: 'hours', header: 'Calling hours', render: (c) => (c.windowStart ? `${c.windowStart}–${c.windowEnd}` : 'Any time') },
          {
            key: 'actions', header: '', render: (c) => (
              <div className="row">
                <Button size="small" variant="secondary" onClick={() => showQueue(c)}>Queue</Button>
                {manage && <>
                {c.status === 'draft' && <Button size="small" onClick={() => act(c, 'activate')}>Start</Button>}
                {c.status === 'paused' && <Button size="small" onClick={() => act(c, 'activate')}>Resume</Button>}
                {c.status === 'active' && <Button size="small" variant="secondary" onClick={() => act(c, 'pause')}>Pause</Button>}
                {c.status !== 'stopped' && c.status !== 'draft' && <Button size="small" variant="secondary" onClick={() => act(c, 'stop')}>Stop</Button>}
                {c.status !== 'stopped' && <Button size="small" variant="secondary" onClick={() => open(c, 'edit')}>Edit</Button>}
                {c.status !== 'stopped' && <Button size="small" variant="secondary" onClick={() => open(c, 'assign')}>Assign</Button>}
                {c.status !== 'active' && <Button size="small" variant="danger" onClick={() => remove(c)}>Delete</Button>}
                </>}
              </div>
            ),
          },
        ]}
      />
    </>
  );
}

function CampaignForm({ campaign, onSaved, onCancel }: { campaign?: CampaignDetail; onSaved: () => void; onCancel: () => void }) {
  const [f, setF] = useState({
    name: campaign?.name ?? '', type: campaign?.type ?? 'manual', description: campaign?.description ?? '', script: campaign?.script ?? '',
    windowStart: campaign?.windowStart ?? '', windowEnd: campaign?.windowEnd ?? '', startsAt: toLocal(campaign?.startsAt ?? null), endsAt: toLocal(campaign?.endsAt ?? null),
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!f.name.trim()) return setError('Enter the campaign name');
    setBusy(true); setError(null);
    const iso = (v: string) => (v ? new Date(v).toISOString() : null);
    try {
      if (campaign) {
        await api.patch(`/campaigns/${campaign.id}`, { name: f.name, type: f.type, description: f.description.trim() || null, script: f.script.trim() || null,
          windowStart: f.windowStart || null, windowEnd: f.windowEnd || null, startsAt: iso(f.startsAt), endsAt: iso(f.endsAt) });
      } else {
        const body: Record<string, string> = { name: f.name, type: f.type };
        if (f.description.trim()) body.description = f.description.trim();
        if (f.script.trim()) body.script = f.script.trim();
        if (f.windowStart) body.windowStart = f.windowStart;
        if (f.windowEnd) body.windowEnd = f.windowEnd;
        if (f.startsAt) body.startsAt = iso(f.startsAt)!;
        if (f.endsAt) body.endsAt = iso(f.endsAt)!;
        await api.post('/campaigns', body);
      }
      onSaved();
    } catch (err) { setError(errText(err, 'Save failed')); } finally { setBusy(false); }
  }

  return (
    <Card title={campaign ? `Edit ${campaign.name}` : 'New campaign'}>
      <form onSubmit={submit} noValidate style={{ maxWidth: 560 }}>
        {error && <Alert>{error}</Alert>}
        <TextField label="Name *" value={f.name} onChange={set('name')} autoComplete="off" />
        <SelectField label="Type" value={f.type} onChange={set('type')} options={CAMPAIGN_TYPES.map((t) => ({ value: t, label: `${typeLabel(t)} — ${TYPE_HELP[t]}` }))} />
        <TextField label="Description" value={f.description} onChange={set('description')} autoComplete="off" />
        <div className="row">
          <TextField label="Calling hours from" type="time" value={f.windowStart} onChange={set('windowStart')} />
          <TextField label="until" type="time" value={f.windowEnd} onChange={set('windowEnd')} />
        </div>
        <div className="row">
          <TextField label="Starts on" type="datetime-local" value={f.startsAt} onChange={set('startsAt')} />
          <TextField label="Ends on" type="datetime-local" value={f.endsAt} onChange={set('endsAt')} />
        </div>
        <div className="field"><label htmlFor="camp-script">Script for agents</label><textarea id="camp-script" rows={6} maxLength={20000} value={f.script} onChange={(e) => setF({ ...f, script: e.target.value })} /></div>
        <div className="row"><Button busy={busy}>{campaign ? 'Save campaign' : 'Create campaign'}</Button><Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button></div>
      </form>
    </Card>
  );
}

/** Who works on the campaign, and which call outcomes they may pick. */
function Assignments({ campaign, onDone }: { campaign: CampaignDetail; onDone: () => void }) {
  const [users, setUsers] = useState<UserView[]>([]);
  const [teams, setTeams] = useState<TeamView[]>([]);
  const [outcomes, setOutcomes] = useState<DispositionView[]>([]);
  const [agentIds, setAgentIds] = useState(new Set(campaign.agentIds));
  const [teamIds, setTeamIds] = useState(new Set(campaign.teamIds));
  const [outcomeIds, setOutcomeIds] = useState(new Set(campaign.dispositionIds));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<{ items: UserView[] }>('/users?limit=200').then((r) => setUsers(r.items.filter((u) => u.status === 'active'))).catch((e) => setError(errText(e, 'Failed to load agents')));
    api.get<TeamView[]>('/teams').then(setTeams).catch(() => undefined);
    api.get<DispositionView[]>('/dispositions').then((d) => setOutcomes(d.filter((x) => x.active))).catch(() => undefined);
  }, []);

  async function save() {
    setBusy(true);
    try {
      await api.put(`/campaigns/${campaign.id}/agents`, { ids: [...agentIds] });
      await api.put(`/campaigns/${campaign.id}/teams`, { ids: [...teamIds] });
      await api.put(`/campaigns/${campaign.id}/dispositions`, { ids: [...outcomeIds] });
      onDone();
    } catch (e) { setError(errText(e, 'Save failed')); } finally { setBusy(false); }
  }

  const group = <T extends { id: string }>(title: string, rows: T[], name: (r: T) => string, chosen: Set<string>, set: (s: Set<string>) => void, hint?: string) => (
    <div style={{ marginBottom: 16 }}>
      <h3 style={{ fontSize: 14, margin: '0 0 6px' }}>{title}</h3>
      {hint && <p className="hint" style={{ margin: '0 0 6px' }}>{hint}</p>}
      {rows.length === 0 ? <p className="hint">None yet.</p> : (
        <div className="checks">
          {rows.map((r) => (
            <label key={r.id}><input type="checkbox" checked={chosen.has(r.id)} onChange={() => { const n = new Set(chosen); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); set(n); }} /> {name(r)}</label>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <Card title={`Who works on ${campaign.name}`}>
      {error && <Alert>{error}</Alert>}
      {group('Agents', users, (u) => u.displayName, agentIds, setAgentIds)}
      {group('Teams', teams, (t) => t.name, teamIds, setTeamIds)}
      {group('Call outcomes agents may choose', outcomes, (d) => d.name, outcomeIds, setOutcomeIds, 'Tick none to allow every outcome.')}
      <div className="row"><Button busy={busy} onClick={save}>Save</Button><Button variant="secondary" onClick={onDone}>Cancel</Button></div>
    </Card>
  );
}

function Dispositions({ manage }: { manage: boolean }) {
  const [rows, setRows] = useState<DispositionView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const load = useCallback(async () => {
    try { setRows(await api.get<DispositionView[]>('/dispositions')); setError(null); } catch (e) { setError(errText(e, 'Failed to load call outcomes')); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function toggle(d: DispositionView) {
    try { await api.patch(`/dispositions/${d.id}`, { active: !d.active }); await load(); } catch (e) { setError(errText(e, 'Could not change the call outcome')); }
  }
  async function remove(d: DispositionView) {
    if (!(await confirmDialog({ title: 'Delete call outcome?', message: `"${d.name}" is no longer offered to agents. Leads that already have it keep their status.`, confirmLabel: 'Delete', danger: true }))) return;
    try { await api.delete(`/dispositions/${d.id}`); await load(); } catch (e) { setError(errText(e, 'Delete failed')); }
  }

  return (
    <>
      <Notice>The choices an agent has after a call. Each one moves the lead to a status. Built-in outcomes can be switched off but not deleted.</Notice>
      {manage && <div className="row" style={{ marginBottom: 12 }}><Button onClick={() => setAdding(!adding)}>{adding ? 'Close' : 'New call outcome'}</Button></div>}
      {adding && <NewDisposition onSaved={() => { setAdding(false); load(); }} />}
      {error && <Alert>{error}</Alert>}
      <DataTable
        rows={rows}
        rowKey={(d) => d.id}
        empty="No call outcomes."
        columns={[
          { key: 'name', header: 'Call outcome', render: (d) => <><strong>{d.name}</strong>{d.isSystem && <div className="hint">Built in</div>}</> },
          { key: 'status', header: 'Lead becomes', render: (d) => statusLabel(d.leadStatus) },
          { key: 'cb', header: 'Needs callback time', render: (d) => (d.requiresCallback ? 'Yes' : 'No') },
          { key: 'on', header: 'Offered', render: (d) => <Badge tone={d.active ? 'ok' : 'off'}>{d.active ? 'On' : 'Off'}</Badge> },
          {
            key: 'actions', header: '', render: (d) => manage && (
              <div className="row">
                <Button size="small" variant="secondary" onClick={() => toggle(d)}>{d.active ? 'Switch off' : 'Switch on'}</Button>
                {!d.isSystem && <Button size="small" variant="danger" onClick={() => remove(d)}>Delete</Button>}
              </div>
            ),
          },
        ]}
      />
    </>
  );
}

function NewDisposition({ onSaved }: { onSaved: () => void }) {
  const [f, setF] = useState({ name: '', leadStatus: 'interested', requiresCallback: false });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const code = f.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    if (!/^[a-z][a-z0-9_]{1,39}$/.test(code)) return setError('Give the call outcome a name that starts with a letter');
    setBusy(true); setError(null);
    try { await api.post('/dispositions', { code, name: f.name.trim(), leadStatus: f.leadStatus, requiresCallback: f.requiresCallback }); onSaved(); } catch (err) { setError(errText(err, 'Save failed')); } finally { setBusy(false); }
  }
  return (
    <Card title="New call outcome">
      <form onSubmit={submit} noValidate style={{ maxWidth: 420 }}>
        {error && <Alert>{error}</Alert>}
        <TextField label="Name *" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="off" />
        <SelectField label="Lead becomes" value={f.leadStatus} onChange={(e) => setF({ ...f, leadStatus: e.target.value })} options={LEAD_STATUSES.map((s) => ({ value: s, label: statusLabel(s) }))} />
        <div className="field"><label><input type="checkbox" checked={f.requiresCallback} onChange={(e) => setF({ ...f, requiresCallback: e.target.checked })} /> Agent must give a callback time</label></div>
        <Button busy={busy}>Add call outcome</Button>
      </form>
    </Card>
  );
}

/** How the campaign's leads stand right now. */
function QueueCard({ name, q, onClose }: { name: string; q: CampaignQueue; onClose: () => void }) {
  const total = Object.values(q.byStatus).reduce((a, b) => a + b, 0);
  return (
    <Card title={`Queue: ${name}`}>
      <div className="stats">
        <div className="stat"><div className="hint">Can be called now</div><div className="stat-value">{q.callable}</div></div>
        <div className="stat"><div className="hint">Not yet given to an agent</div><div className="stat-value">{q.unassigned}</div></div>
        <div className="stat"><div className="hint">Callbacks waiting</div><div className="stat-value">{q.callbacksWaiting}</div></div>
        <div className="stat off"><div className="hint">Held back: Do Not Call</div><div className="stat-value">{q.blockedByDnc}</div></div>
      </div>
      <p className="hint">{total} lead{total === 1 ? '' : 's'}: {Object.entries(q.byStatus).map(([k, v]) => `${statusLabel(k)} ${v}`).join(' · ') || 'none yet'}</p>
      <Button size="small" variant="secondary" onClick={onClose}>Close</Button>
    </Card>
  );
}
