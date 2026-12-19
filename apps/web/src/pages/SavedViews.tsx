import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, SelectField, TextField } from '@dialer/ui';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { errText } from '../components/kit';
import { t } from '../i18n';

interface View { id: string; name: string; filters: Record<string, string>; shared: boolean; mine: boolean }

/** Named sets of the Leads filters, to come back to: a person's own, and ones an administrator shares with everyone. */
export function SavedViews({ page, current, onApply }: { page: string; current: Record<string, string>; onApply: (f: Record<string, string>) => void }) {
  const { can } = useAuth();
  const [views, setViews] = useState<View[]>([]);
  const [pick, setPick] = useState('');
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => { api.get<View[]>(`/saved-views?page=${page}`).then(setViews).catch(() => setViews([])); }, [page]);
  useEffect(load, [load]);

  const chosen = views.find((v) => v.id === pick);
  async function save() {
    setError(null);
    try {
      const v = await api.post<View>('/saved-views', { page, name, filters: current, shared });
      setName(''); setShared(false); setSaving(false); setPick(v.id); load();
    } catch (e) { setError(errText(e, 'Could not save the selection')); }
  }
  async function remove() {
    if (!chosen) return;
    try { await api.delete(`/saved-views/${chosen.id}`); setPick(''); load(); } catch (e) { setError(errText(e, 'Could not remove it')); }
  }

  return (
    <div className="stack" style={{ marginBottom: 12 }}>
      {error && <Alert>{error}</Alert>}
      <div className="inline-form">
        <SelectField label={t('Saved selections')} value={pick} onChange={(e) => { setPick(e.target.value); const v = views.find((x) => x.id === e.target.value); if (v) onApply(v.filters); }}
          options={[{ value: '', label: views.length ? t('Choose one…') : t('None saved yet') }, ...views.map((v) => ({ value: v.id, label: `${v.name}${v.shared ? ' (shared)' : ''}` }))]} />
        {chosen && (chosen.mine || can('tenant:manage')) && <Button type="button" size="small" variant="danger" onClick={() => void remove()}>{t('Remove')}</Button>}
        <Button type="button" size="small" variant="secondary" onClick={() => setSaving((s) => !s)}>{saving ? t('Cancel') : t('Save these filters')}</Button>
      </div>
      {saving && (
        <div className="inline-form">
          <TextField label={t('Name')} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          {can('tenant:manage') && <label className="choice"><input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />{' '}{t('Share with everyone')}</label>}
          <Button type="button" disabled={!name.trim()} onClick={() => void save()}>{t('Save')}</Button>
        </div>
      )}
    </div>
  );
}
