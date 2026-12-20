import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, SelectField, TextField } from '@dialer/ui';
import { api } from '../api/client';
import { errText } from './kit';
import { t } from '../i18n';
import { serverText } from '../i18n/serverText';

interface Schedule { id: string; name: string; reportKey: string; format: string; frequency: string; recipients: string[]; active: boolean; nextRunAt: string | null; lastResult: string | null; createdByName: string | null }
interface Data { mailReady: boolean; people: { id: string; name: string }[]; items: Schedule[] }

const EVERY: Record<string, string> = { daily: t('Every day'), weekly: t('Every Monday'), monthly: t('On the 1st of each month') };

/** Reports e-mailed on a schedule: the ones already set up, and a form for the report that is open. */
export function ReportSchedules({ reportKey, filters, titles }: { reportKey: string; filters: { campaignId: string; userId: string; teamId: string }; titles: Record<string, string> }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [frequency, setFrequency] = useState('daily');
  const [format, setFormat] = useState('xlsx');
  const [to, setTo] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api.get<Data>('/report-schedules').then(setData).catch((e) => setError(errText(e, 'Failed to load the schedules'))), []);
  useEffect(() => { void load(); }, [load]);

  async function change(work: () => Promise<unknown>) {
    setBusy(true); setError(null);
    try { await work(); await load(); } catch (e) { setError(errText(e, 'Could not change the schedule')); } finally { setBusy(false); }
  }
  const create = () => change(async () => {
    const chosen = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
    await api.post('/report-schedules', { name, reportKey, format, frequency, recipients: to, ...chosen });
    setName(''); setTo([]);
  });

  if (!data) return error ? <Alert>{error}</Alert> : null;
  return (
    <Card title={t('E-mailed reports')} className="stack no-print">
      {!data.mailReady && <Alert>{t('E-mail is not set up on this site yet, so nothing is sent. Schedules can be prepared and will start once it is.')}</Alert>}
      {error && <Alert>{error}</Alert>}
      {data.items.length > 0 && (
        <ul className="mon-list">
          {data.items.map((s) => (
            <li key={s.id}>
              <span><strong>{s.name}</strong>
                <span className="hint"> · {serverText(titles[s.reportKey] ?? s.reportKey)} · {EVERY[s.frequency]} · {s.format === 'xlsx' ? 'Excel' : 'CSV'}{s.lastResult ? ` · ${s.lastResult}` : ''}{s.active ? '' : ` · ${t('switched off')}`}</span></span>
              <span className="row">
                <Button size="small" variant="secondary" disabled={busy} onClick={() => void change(() => api.request('PUT', `/report-schedules/${s.id}/active`, { active: !s.active }))}>{s.active ? t('Switch off') : t('Switch on')}</Button>
                <Button size="small" variant="danger" disabled={busy} onClick={() => void change(() => api.delete(`/report-schedules/${s.id}`))}>{t('Remove')}</Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {reportKey ? (
        <details>
          <summary>{t('E-mail this report on a schedule')}</summary>
          <div className="inline-form" style={{ marginTop: 12 }}>
            <TextField label={t('Name')} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            <SelectField label={t('How often')} value={frequency} onChange={(e) => setFrequency(e.target.value)} options={Object.entries(EVERY).map(([value, label]) => ({ value, label }))} />
            <SelectField label={t('File')} value={format} onChange={(e) => setFormat(e.target.value)} options={[{ value: 'xlsx', label: 'Excel' }, { value: 'csv', label: 'CSV' }]} />
          </div>
          <p className="hint">{t('Send to')}</p>
          <div className="row">
            {data.people.map((p) => (
              <label key={p.id} className="choice"><input type="checkbox" checked={to.includes(p.id)} onChange={(e) => setTo(e.target.checked ? [...to, p.id] : to.filter((x) => x !== p.id))} /> {p.name}</label>
            ))}
          </div>
          <p className="hint">{t('Sent at 07:00 India time, with the filters chosen above. A daily report covers yesterday, a weekly one the last 7 days, a monthly one the month before.')}</p>
          <Button busy={busy} disabled={!name.trim() || !to.length} onClick={() => void create()}>{t('Schedule it')}</Button>
        </details>
      ) : data.items.length === 0 && <p className="hint">{t('Open a report to have it e-mailed on a schedule.')}</p>}
    </Card>
  );
}
