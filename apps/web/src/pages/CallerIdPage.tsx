import { FormEvent, useCallback, useEffect, useState } from 'react';
import { t } from '../i18n';
import type { CallerIdSettings } from '@dialer/shared-types';
import { Alert, Button, Card, PageHeader, SelectField, TextField } from '@dialer/ui';
import { api } from '../api/client';
import { errText, Notice } from '../components/kit';

const MODES = [
  { value: 'off', label: t('Off: the call server decides') },
  { value: 'sticky', label: t('Same customer, same number') },
  { value: 'rotate', label: t('Take turns') },
];

/** The numbers customers may see when an agent calls them, and how one is chosen for each call. */
export function CallerIdPage() {
  const [data, setData] = useState<CallerIdSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const [label, setLabel] = useState('');
  const load = useCallback(() => { api.get<CallerIdSettings>('/caller-id').then(setData).catch((e) => setError(errText(e, 'Could not load'))); }, []);
  useEffect(load, [load]);

  async function run(fn: () => Promise<unknown>, fail: string) {
    setError(null);
    try { await fn(); load(); } catch (e) { setError(errText(e, fail)); }
  }
  async function add(e: FormEvent) {
    e.preventDefault();
    await run(async () => { await api.post('/caller-id/numbers', { phone, ...(label.trim() ? { label: label.trim() } : {}) }); setPhone(''); setLabel(''); }, 'Could not add the number');
  }

  return (
    <>
      <PageHeader title={t('Caller ID')} />
      <Notice>{t('The number a customer sees when an agent calls. Each call asks the call server to show one of your numbers. Whether it is shown depends on the call server and the carrier behind it, and they may only allow numbers your company owns.')}</Notice>
      {error && <Alert>{error}</Alert>}
      {data && (
        <Card title={t('How a number is chosen')}>
          <SelectField label={t('Choose the number')} value={data.mode} onChange={(e) => void run(() => api.put('/caller-id/mode', { mode: e.target.value }), 'Could not change it')} options={MODES} />
          <p className="hint">{t('Same customer, same number: a customer is shown the number they were last shown, so they see one number from you. Take turns: calls use the numbers one after the other.')}</p>
        </Card>
      )}
      <Card title={t('Your numbers')}>
        {data && data.numbers.length === 0 && <p className="hint">{t('None yet.')}</p>}
        <ul className="mon-list">
          {data?.numbers.map((n) => (
            <li key={n.id}>{n.phone}{n.label ? ` (${n.label})` : ''} <Button size="small" variant="danger" onClick={() => void run(() => api.delete(`/caller-id/numbers/${n.id}`), 'Could not remove it')}>{t('Remove')}</Button></li>
          ))}
        </ul>
        <form className="inline-form" onSubmit={(e) => void add(e)}>
          <TextField label={t('Number')} value={phone} maxLength={40} onChange={(e) => setPhone(e.target.value)} />
          <TextField label={t('Name (optional)')} value={label} maxLength={40} onChange={(e) => setLabel(e.target.value)} />
          <Button type="submit" disabled={!phone.trim()}>{t('Add')}</Button>
        </form>
      </Card>
    </>
  );
}
