import { FormEvent, useCallback, useEffect, useState } from 'react';
import type { WorkflowRuleView } from '@dialer/shared-types';
import { Alert, Badge, Button, SelectField, TextField, confirmDialog } from '@dialer/ui';
import { api, DispositionView, LEAD_STATUSES } from '../api/client';
import { errText, Notice } from '../components/kit';
import { statusLabel } from './LeadDetail';
import { t } from '../i18n';

const ACTIONS = [
  { value: 'callback', label: t('Plan a callback') },
  { value: 'status', label: t('Change the lead\'s status') },
  { value: 'notice', label: t('Tell the supervisors') },
  { value: 'email', label: t('E-mail the customer') },
  { value: 'sms', label: t('Send the customer an SMS') },
];

const describe = (r: WorkflowRuleView) =>
  r.action === 'callback' ? `Plan a callback in ${r.callbackHours} hour${r.callbackHours === 1 ? '' : 's'}`
    : r.action === 'status' ? `Change the status to ${statusLabel(r.status ?? '')}`
      : r.action === 'email' ? `E-mail the customer: ${r.message}` : r.action === 'sms' ? `Send the customer an SMS: ${r.message}` : `Tell the supervisors: ${r.message}`;

/** "When this outcome is saved on a lead, then do this." Made by an administrator; runs by itself after each saved outcome. */
export function WorkflowRules() {
  const [rules, setRules] = useState<WorkflowRuleView[]>([]);
  const [outcomes, setOutcomes] = useState<DispositionView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [f, setF] = useState({ name: '', dispositionId: '', action: 'callback', hours: '24', status: 'no_answer', message: '' });
  const load = useCallback(() => { api.get<WorkflowRuleView[]>('/workflow-rules').then(setRules).catch((e) => setError(errText(e, 'Could not load the rules'))); }, []);
  useEffect(() => { load(); api.get<DispositionView[]>('/dispositions').then((d) => setOutcomes(d.filter((x) => x.active))).catch(() => undefined); }, [load]);

  async function add(e: FormEvent) {
    e.preventDefault(); setError(null);
    try {
      await api.post('/workflow-rules', {
        name: f.name.trim(), dispositionId: f.dispositionId || outcomes[0]?.id, action: f.action,
        ...(f.action === 'callback' ? { callbackHours: Number(f.hours) } : f.action === 'status' ? { status: f.status } : { message: f.message.trim() }),
      });
      setF({ ...f, name: '', message: '' }); load();
    } catch (x) { setError(errText(x, 'Could not save the rule')); }
  }
  async function toggle(r: WorkflowRuleView) { try { await api.put(`/workflow-rules/${r.id}/active`, { active: !r.active }); load(); } catch (x) { setError(errText(x, 'Could not change the rule')); } }
  async function remove(r: WorkflowRuleView) {
    if (!(await confirmDialog({ title: t('Delete this rule?'), message: t('"{name}" stops running. Leads it already changed keep their changes.', { name: r.name }), confirmLabel: t('Delete'), danger: true }))) return;
    try { await api.delete(`/workflow-rules/${r.id}`); load(); } catch (x) { setError(errText(x, 'Delete failed')); }
  }

  return (
    <div className="stack" style={{ marginTop: 20 }}>
      <h3 style={{ margin: 0 }}>{t('Automatic rules')}</h3>
      <Notice>{t('When an agent saves one of these call outcomes on a lead, the rule runs by itself. A callback rule does nothing when the agent already chose a callback time.')}</Notice>
      {(f.action === 'email' || f.action === 'sms') && <Notice>{t('E-mail needs the mail server to be set up, and SMS needs an SMS connection with a sending address under Integrations. Nothing is sent to a customer who withdrew consent; what happened is written on the lead.')}</Notice>}
      {error && <Alert>{error}</Alert>}
      {rules.length === 0 ? <p className="hint">{t('No rules yet.')}</p> : (
        <ul className="mon-list">
          {rules.map((r) => (
            <li key={r.id}>
              <strong>{r.name}</strong>{' '}{t('· when the outcome is')}{' '}<strong>{r.dispositionName ?? 'removed'}</strong>: {describe(r)} <Badge tone={r.active ? 'ok' : 'off'}>{r.active ? t('On') : t('Off')}</Badge>{' '}
              <Button size="small" variant="secondary" onClick={() => void toggle(r)}>{r.active ? t('Switch off') : t('Switch on')}</Button>{' '}
              <Button size="small" variant="danger" onClick={() => void remove(r)}>{t('Delete')}</Button>
            </li>
          ))}
        </ul>
      )}
      <form className="inline-form" onSubmit={(e) => void add(e)}>
        <TextField label={t('Name of the rule')} value={f.name} maxLength={80} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <SelectField label={t('When the outcome is')} value={f.dispositionId || outcomes[0]?.id || ''} onChange={(e) => setF({ ...f, dispositionId: e.target.value })} options={outcomes.map((o) => ({ value: o.id, label: o.name }))} />
        <SelectField label={t('Then')} value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })} options={ACTIONS} />
        {f.action === 'callback' && <TextField label={t('Hours until the callback (1 to 168)')} type="number" min={1} max={168} value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} />}
        {f.action === 'status' && <SelectField label={t('New status')} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} options={LEAD_STATUSES.map((s) => ({ value: s, label: statusLabel(s) }))} />}
        {(f.action === 'notice' || f.action === 'email' || f.action === 'sms') && <TextField label={t('Message')} value={f.message} maxLength={200} onChange={(e) => setF({ ...f, message: e.target.value })} />}
        <Button type="submit" disabled={!f.name.trim() || outcomes.length === 0 || (['notice', 'email', 'sms'].includes(f.action) && !f.message.trim())}>{t('Add rule')}</Button>
      </form>
    </div>
  );
}
