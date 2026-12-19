import { FormEvent, useCallback, useEffect, useState } from 'react';
import { t } from '../i18n';
import { Alert, Button, TextField } from '@dialer/ui';
import { api } from '../api/client';
import { errText } from '../components/kit';

export interface ExtraNumber { id: string; phone: string; label: string | null }

/**
 * The other numbers of a lead, tried after the main one. With `onCall` each has a Call button (Agent Console);
 * with `canEdit` numbers can be added and removed (the lead screen).
 */
export function LeadNumbers({ leadId, canEdit = false, onCall, callDisabled = false }: {
  leadId: string; canEdit?: boolean; onCall?: (n: ExtraNumber) => void; callDisabled?: boolean;
}) {
  const [items, setItems] = useState<ExtraNumber[]>([]);
  const [phone, setPhone] = useState('');
  const [label, setLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => { api.get<ExtraNumber[]>(`/leads/${leadId}/numbers`).then(setItems).catch(() => setItems([])); }, [leadId]);
  useEffect(load, [load]);

  async function add(e: FormEvent) {
    e.preventDefault(); setError(null);
    try { await api.post(`/leads/${leadId}/numbers`, { phone, ...(label.trim() ? { label: label.trim() } : {}) }); setPhone(''); setLabel(''); load(); }
    catch (x) { setError(errText(x, 'Could not add the number')); }
  }
  async function remove(id: string) {
    setError(null);
    try { await api.delete(`/leads/${leadId}/numbers/${id}`); load(); } catch (x) { setError(errText(x, 'Could not remove the number')); }
  }

  if (!items.length && !canEdit) return null;
  return (
    <div className="stack" style={{ margin: '8px 0' }}>
      <h3 style={{ margin: '8px 0 4px', fontSize: 14 }}>{t('Other numbers')}</h3>
      {error && <Alert>{error}</Alert>}
      {items.length === 0 && <p className="hint">{t('None. If the main number does not answer, add another here and it can be called next.')}</p>}
      {items.map((n, i) => (
        <div key={n.id} className="row">
          <span>{i + 2}. {n.phone}{n.label ? ` (${n.label})` : ''}</span>
          {onCall && <Button size="small" disabled={callDisabled} onClick={() => onCall(n)}>{t('Call')}</Button>}
          {canEdit && <Button size="small" variant="danger" onClick={() => void remove(n.id)}>{t('Remove')}</Button>}
        </div>
      ))}
      {canEdit && items.length < 4 && (
        <form className="inline-form" onSubmit={(e) => void add(e)}>
          <TextField label={t('Another number')} value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} />
          <TextField label={t('Whose (optional)')} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} />
          <Button type="submit" size="small" disabled={!phone.trim()}>{t('Add')}</Button>
        </form>
      )}
    </div>
  );
}
