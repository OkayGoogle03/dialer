import { FormEvent, useCallback, useEffect, useState } from 'react';
import { t } from '../i18n';
import { Alert, Badge, Button, Card, SelectField, TextField, confirmDialog } from '@dialer/ui';
import { api, CampaignView, DispositionView, LEAD_STATUSES, LeadDetail, LeadView, UserView } from '../api/client';
import { errText } from '../components/kit';
import { LeadNumbers } from './LeadNumbers';
import { CustomerOverview } from './CustomerOverview';
import { fieldLabel, LeadFieldInput, useLeadFields } from '../components/LeadFields';

export const statusLabel = (s: string) => s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** datetime-local gives local time without a zone; the API wants an exact moment. */
const toIso = (local: string) => new Date(local).toISOString();

interface FormProps { lead?: LeadView; canMove: boolean; campaigns: CampaignView[]; agents: UserView[]; onSaved: () => void; onCancel: () => void }

/** One form for a new lead and for editing one. */
export function LeadForm({ lead, canMove, campaigns, agents, onSaved, onCancel }: FormProps) {
  const [f, setF] = useState({
    name: lead?.name ?? '', phone: lead?.phone ?? '', email: lead?.email ?? '', company: lead?.company ?? '', source: lead?.source ?? '', remarks: lead?.remarks ?? '',
    campaignId: lead?.campaignId ?? '', assignedUserId: lead?.assignedUserId ?? '', status: lead?.status ?? 'new',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fields = useLeadFields().filter((x) => x.active);
  const [extra, setExtra] = useState<Record<string, string>>({});
  const extraValue = (key: string) => extra[key] ?? lead?.customValues?.[key] ?? '';
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!f.name.trim()) return setError(t('Enter the name'));
    if (!f.phone.trim()) return setError(t('Enter the mobile number'));
    setBusy(true); setError(null);
    try {
      if (lead) {
        await api.patch(`/leads/${lead.id}`, {
          name: f.name, phone: f.phone, email: f.email.trim() || null, company: f.company.trim() || null, source: f.source.trim() || null, remarks: f.remarks.trim() || null, status: f.status,
          ...(Object.keys(extra).length ? { customValues: extra } : {}),
          ...(canMove ? { campaignId: f.campaignId || null, assignedUserId: f.assignedUserId || null } : {}),
        });
      } else {
        const body: Record<string, unknown> = { name: f.name, phone: f.phone };
        const filled = Object.fromEntries(Object.entries(extra).filter(([, v]) => v.trim()));
        if (Object.keys(filled).length) body.customValues = filled;
        for (const k of ['email', 'company', 'source', 'remarks', 'campaignId', 'assignedUserId'] as const) if (f[k].trim()) body[k] = f[k].trim();
        await api.post('/leads', body);
      }
      onSaved();
    } catch (err) { setError(errText(err, 'Save failed')); } finally { setBusy(false); }
  }

  return (
    <form onSubmit={submit} noValidate style={{ maxWidth: 560 }}>
      {error && <Alert>{error}</Alert>}
      <TextField label={t('Name *')} value={f.name} onChange={set('name')} autoComplete="off" />
      <TextField label={t('Mobile number *')} value={f.phone} onChange={set('phone')} autoComplete="off" hint={t('10-digit Indian number, or +country code and number')} />
      <TextField label={t('Email')} type="email" value={f.email} onChange={set('email')} autoComplete="off" />
      <TextField label={t('Company')} value={f.company} onChange={set('company')} autoComplete="off" />
      <TextField label={t('Source')} value={f.source} onChange={set('source')} autoComplete="off" hint={t('Where this lead came from')} />
      {canMove && campaigns.length > 0 && <SelectField label={t('Campaign')} value={f.campaignId} onChange={set('campaignId')} options={[{ value: '', label: t('No campaign') }, ...campaigns.filter((c) => c.status !== 'stopped' || c.id === f.campaignId).map((c) => ({ value: c.id, label: c.name }))]} />}
      {canMove && agents.length > 0 && <SelectField label={t('Agent')} value={f.assignedUserId} onChange={set('assignedUserId')} options={[{ value: '', label: t('Not given to anyone') }, ...agents.map((u) => ({ value: u.id, label: u.displayName }))]} />}
      {lead && <SelectField label={t('Status')} value={f.status} onChange={set('status')} options={LEAD_STATUSES.map((s) => ({ value: s, label: statusLabel(s) }))} />}
      {fields.map((x) => <LeadFieldInput key={x.id} field={x} value={extraValue(x.key)} onChange={(v) => setExtra((e) => ({ ...e, [x.key]: v }))} />)}
      <div className="field"><label htmlFor="lead-remarks">{t('Remarks')}</label><textarea id="lead-remarks" rows={3} maxLength={1000} value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} /></div>
      <div className="row"><Button busy={busy}>{lead ? t('Save lead') : t('Add lead')}</Button><Button type="button" variant="secondary" onClick={onCancel}>{t('Cancel')}</Button></div>
    </form>
  );
}

interface PanelProps { id: string; manage: boolean; campaigns: CampaignView[]; agents: UserView[]; onChanged: () => void; onClose: () => void }

/** Everything about one lead: details, what happened so far, a note box, the outcome of a call, archive and delete. */
export function LeadDetailPanel({ id, manage, campaigns, agents, onChanged, onClose }: PanelProps) {
  const [lead, setLead] = useState<LeadDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const fields = useLeadFields().filter((x) => x.active);
  const reload = useCallback(async () => {
    try { setLead(await api.get<LeadDetail>(`/leads/${id}`)); setError(null); } catch (e) { setError(errText(e, 'Failed to load the lead')); }
  }, [id]);
  useEffect(() => { setEditing(false); reload(); }, [reload]);
  const changed = () => { reload(); onChanged(); };

  async function run(fn: () => Promise<unknown>, fail: string) {
    try { await fn(); setError(null); changed(); } catch (e) { setError(errText(e, fail)); }
  }

  async function remove() {
    if (!lead || !(await confirmDialog({ title: t('Delete this lead?'), message: t('{name} ({phone}) is deleted and the number can be added again.', { name: lead.name, phone: lead.phone }), confirmLabel: t('Delete'), danger: true }))) return;
    try { await api.delete(`/leads/${lead.id}`); onChanged(); onClose(); } catch (e) { setError(errText(e, 'Delete failed')); }
  }

  if (!lead) return <Card title={t('Lead')}>{error ? <Alert>{error}</Alert> : <p className="hint">{t('Loading…')}</p>}</Card>;
  const archived = !!lead.archivedAt;
  return (
    <Card title={lead.name}>
      {error && <Alert>{error}</Alert>}
      {editing ? (
        <LeadForm lead={lead} canMove={manage} campaigns={campaigns} agents={agents} onSaved={() => { setEditing(false); changed(); }} onCancel={() => setEditing(false)} />
      ) : (
        <>
          <dl className="call-details">
            <div><dt>{t('Mobile')}</dt><dd>{lead.phone}</dd></div>
            <div><dt>{t('Status')}</dt><dd><Badge>{statusLabel(lead.status)}</Badge>{archived && <Badge tone="off">{t('Archived')}</Badge>}</dd></div>
            <div><dt>{t('Email')}</dt><dd>{lead.email ?? '—'}</dd></div>
            <div><dt>{t('Company')}</dt><dd>{lead.company ?? '—'}</dd></div>
            <div><dt>{t('Source')}</dt><dd>{lead.source ?? '—'}</dd></div>
            <div><dt>{t('Campaign')}</dt><dd>{lead.campaignName ?? '—'}</dd></div>
            <div><dt>{t('Agent')}</dt><dd>{lead.assignedUserName ?? '—'}</dd></div>
            <div><dt>{t('Follow-up')}</dt><dd>{lead.nextFollowUpAt ? new Date(lead.nextFollowUpAt).toLocaleString() : '—'}</dd></div>
            <div><dt>{t('Remarks')}</dt><dd>{lead.remarks ?? '—'}</dd></div>
            {fields.map((x) => <div key={x.id}><dt>{fieldLabel(x)}</dt><dd>{lead.customValues?.[x.key] ?? '—'}</dd></div>)}
          </dl>
          <div className="row" style={{ margin: '12px 0' }}>
            {!archived && <Button size="small" onClick={() => setEditing(true)}>{t('Edit')}</Button>}
            {manage && !archived && <Button size="small" variant="secondary" onClick={() => run(() => api.post(`/leads/${lead.id}/archive`), 'Archive failed')}>{t('Archive')}</Button>}
            {manage && archived && <Button size="small" variant="secondary" onClick={() => run(() => api.post(`/leads/${lead.id}/restore`), 'Restore failed')}>{t('Restore')}</Button>}
            {manage && archived && <Button size="small" variant="danger" onClick={remove}>{t('Delete')}</Button>}
            <Button size="small" variant="secondary" onClick={onClose}>{t('Close')}</Button>
          </div>
          <LeadNumbers leadId={lead.id} canEdit={!archived} />
          <CustomerOverview leadId={lead.id} refresh={lead.history.length} />
          {!archived && <CallOutcome lead={lead} onSaved={changed} onError={setError} />}
          {!archived && <AddNote leadId={lead.id} onSaved={changed} onError={setError} />}
          <h3 style={{ margin: '16px 0 6px', fontSize: 14 }}>{t('History')}</h3>
          {lead.history.length === 0 ? <p className="hint">{t('Nothing yet.')}</p> : (
            <ul className="hint" style={{ margin: 0, paddingLeft: 18 }}>
              {[...lead.history].reverse().map((h) => <li key={h.id}><strong>{new Date(h.createdAt).toLocaleString()}</strong> · {h.userName ?? t('System')} · {h.summary}</li>)}
            </ul>
          )}
        </>
      )}
    </Card>
  );
}

function AddNote({ leadId, onSaved, onError }: { leadId: string; onSaved: () => void; onError: (m: string) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!text.trim()) return;
    setBusy(true);
    try { await api.post(`/leads/${leadId}/notes`, { text: text.trim() }); setText(''); onSaved(); } catch (e) { onError(errText(e, 'Could not save the note')); } finally { setBusy(false); }
  }
  return (
    <div className="row" style={{ alignItems: 'flex-end', marginBottom: 8 }}>
      <TextField label={t('Add a note')} value={text} maxLength={500} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } }} />
      <Button size="small" busy={busy} onClick={save}>{t('Save note')}</Button>
    </div>
  );
}

/** The result of a call: moves the lead to the matching status; a callback needs a time. */
function CallOutcome({ lead, onSaved, onError }: { lead: LeadDetail; onSaved: () => void; onError: (m: string) => void }) {
  const [list, setList] = useState<DispositionView[]>([]);
  const [allowed, setAllowed] = useState<string[]>([]);
  const [code, setCode] = useState('');
  const [remarks, setRemarks] = useState('');
  const [when, setWhen] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get<DispositionView[]>('/dispositions').then((d) => setList(d.filter((x) => x.active))).catch(() => undefined); }, []);
  useEffect(() => {
    setAllowed([]);
    if (lead.campaignId) api.get<{ dispositionIds: string[] }>(`/campaigns/${lead.campaignId}`).then((c) => setAllowed(c.dispositionIds)).catch(() => undefined);
  }, [lead.campaignId]);
  const options = list.filter((d) => !allowed.length || allowed.includes(d.id));
  const chosen = options.find((d) => d.id === code);
  if (!options.length) return null;

  async function save() {
    if (!chosen) return onError('Choose the outcome of the call');
    setBusy(true);
    try {
      await api.post(`/leads/${lead.id}/disposition`, { dispositionId: chosen.id, ...(remarks.trim() ? { remarks: remarks.trim() } : {}), ...(when ? { nextFollowUpAt: toIso(when) } : {}) });
      setCode(''); setRemarks(''); setWhen(''); onSaved();
    } catch (e) { onError(errText(e, 'Could not save the outcome')); } finally { setBusy(false); }
  }

  return (
    <div className="row" style={{ alignItems: 'flex-end', marginBottom: 8 }}>
      <SelectField label={t('Call outcome')} value={code} onChange={(e) => setCode(e.target.value)} options={[{ value: '', label: t('Choose…') }, ...options.map((d) => ({ value: d.id, label: d.name }))]} />
      {chosen?.requiresCallback && <TextField label={t('Call back at')} type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />}
      <TextField label={t('Remarks')} value={remarks} maxLength={1000} onChange={(e) => setRemarks(e.target.value)} />
      <Button size="small" busy={busy} onClick={save}>{t('Save outcome')}</Button>
    </div>
  );
}
