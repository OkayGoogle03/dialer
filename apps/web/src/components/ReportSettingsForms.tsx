import { FormEvent, useEffect, useState } from 'react';
import { Button, TextField } from '@dialer/ui';
import { api } from '../api/client';
import { errText } from './kit';
import { t } from '../i18n';

interface Settings { paise: number; acwMinutes: number; chatsWaiting: number; answerRateMin: number; availableMin: number }

/** The price of an outgoing minute, typed in rupees. Saving reruns the report so the costs follow at once. */
export function CallRateForm({ onSaved }: { onSaved: () => void }) {
  const [rate, setRate] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api.get<Settings>('/report-settings').then((s) => setRate(String(s.paise / 100))).catch(() => undefined); }, []);
  async function save(e: FormEvent) {
    e.preventDefault();
    try { await api.put('/report-settings/call-rate', { paise: Math.round(Number(rate) * 100) }); setError(null); onSaved(); } catch (err) { setError(errText(err, 'Could not save the rate')); }
  }
  return (
    <form className="inline-form no-print" onSubmit={save}>
      <TextField label={t('Rate per minute (₹)')} type="number" min={0} max={1000} step={0.01} required value={rate} onChange={(e) => setRate(e.target.value)} />
      <Button type="submit">{t('Save rate')}</Button>
      {error && <p className="hint" role="alert">{error}</p>}
    </form>
  );
}

const FIELDS: [keyof Omit<Settings, 'paise'>, string, number, number][] = [
  ['acwMinutes', t('After-call work longer than (minutes)'), 1, 1440],
  ['chatsWaiting', t('More chats waiting than'), 0, 10000],
  ['answerRateMin', t("Today's answer rate below (%)"), 0, 100],
  ['availableMin', t('Fewer agents available than'), 0, 10000],
];

/** When the "needs attention" strip should speak up. */
export function AlarmLimitsForm() {
  const [v, setV] = useState<Record<string, string> | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => { api.get<Settings>('/report-settings').then((s) => setV(Object.fromEntries(FIELDS.map(([k]) => [k, String(s[k])])))).catch(() => undefined); }, []);
  if (!v) return null;
  async function save(e: FormEvent) {
    e.preventDefault();
    try { await api.put('/report-settings/alarms', Object.fromEntries(FIELDS.map(([k]) => [k, Number(v![k])]))); setMessage(t('Saved.')); } catch (err) { setMessage(errText(err, 'Could not save the limits')); }
  }
  return (
    <details>
      <summary>{t('Alarm limits')}</summary>
      <form className="inline-form" style={{ marginTop: 8 }} onSubmit={save}>
        {FIELDS.map(([k, label, min, max]) => <TextField key={k} label={label} type="number" min={min} max={max} step={1} required value={v[k]} onChange={(e) => { setV({ ...v, [k]: e.target.value }); setMessage(null); }} />)}
        <Button type="submit">{t('Save limits')}</Button>
      </form>
      <p className="hint">{t('0 switches an alarm off. Alarms show at the top of this screen and the dashboard.')}</p>
      {message && <p className="hint" role="status">{message}</p>}
    </details>
  );
}
