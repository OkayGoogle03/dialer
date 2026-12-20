import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Badge, Button, Card, DataTable, PageHeader, SelectField, TextField, confirmDialog } from '@dialer/ui';
import type { WorkforceForecast, WorkforceToday, WorkforceTodayRow, WorkforceWeek } from '@dialer/shared-types';
import { api, saveBlob } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { errText, Notice } from '../components/kit';
import { t } from '../i18n';

const TABS = [{ key: 'today', label: t('Today') }, { key: 'shifts', label: t('Shifts') }, { key: 'forecast', label: t('Forecast') }] as const;
const STATE: Record<string, string> = { available: t('Available'), ringing: t('Ringing'), in_call: t('In call'), on_call: t('In call'), after_call_work: t('After-call work'), break: t('On break'), offline: t('Offline'), logged_out: t('Logged out') };
const STATUS: Record<WorkforceTodayRow['status'], { label: string; tone?: 'ok' | 'off' }> = {
  working: { label: t('At work'), tone: 'ok' }, break: { label: t('On break') }, away: { label: t('Signed out'), tone: 'off' },
  absent: { label: t('Not signed in'), tone: 'off' }, later: { label: t('Starts later') }, done: { label: t('Finished') },
};

/** Days are India time, like the rest of the system. */
const todayIst = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const monday = (day: string) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
const dayName = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** Plan who works when, see how many people each hour is likely to need, and who is at work now. */
export function WorkforcePage() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((x) => x.key === params.get('tab'))?.key ?? 'today';
  const [week, setWeek] = useState(() => monday(todayIst()));

  return (
    <div className="stack">
      <PageHeader title={t('Workforce')} />
      <div className="seg page-tabs" role="group" aria-label={t('Workforce sections')}>
        {TABS.map((x) => <button key={x.key} type="button" aria-pressed={tab === x.key} onClick={() => setParams(x.key === 'today' ? {} : { tab: x.key }, { replace: true })}>{x.label}</button>)}
      </div>
      {tab !== 'today' && (
        <div className="row">
          <Button size="small" variant="secondary" onClick={() => setWeek(addDays(week, -7))}>{t('Previous week')}</Button>
          <strong>{dayName(week)} – {dayName(addDays(week, 6))}</strong>
          <Button size="small" variant="secondary" onClick={() => setWeek(addDays(week, 7))}>{t('Next week')}</Button>
        </div>
      )}
      {tab === 'today' ? <Today /> : tab === 'shifts' ? <Shifts week={week} /> : <Forecast week={week} />}
    </div>
  );
}

function Today() {
  const [data, setData] = useState<WorkforceToday | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const load = () => { if (!document.hidden) api.get<WorkforceToday>('/workforce/today').then((r) => { setData(r); setError(null); }).catch((e) => setError(errText(e, 'Could not load today'))); };
    load();
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      <Notice>{t('Everyone with a shift today, and what they are doing now. This refreshes by itself.')}</Notice>
      {error && <Alert>{error}</Alert>}
      <DataTable
        rows={data?.rows ?? null}
        rowKey={(r) => `${r.userId}-${r.start}`}
        empty={t('Nobody has a shift today. Add shifts under Shifts.')}
        columns={[
          { key: 'a', header: t('Agent'), render: (r) => <><strong>{r.name}</strong>{r.team && <div className="hint">{r.team}</div>}</> },
          { key: 's', header: t('Shift'), render: (r) => `${r.start} – ${r.end}` },
          { key: 'x', header: t('Status'), render: (r) => <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge> },
          { key: 'd', header: t('Doing now'), render: (r) => STATE[r.state] ?? r.state },
          { key: 'l', header: t('Late by'), render: (r) => (r.lateMinutes >= 60 ? t('{h} h {m} min', { h: Math.floor(r.lateMinutes / 60), m: r.lateMinutes % 60 }) : r.lateMinutes > 0 ? t('{n} min', { n: r.lateMinutes }) : '—') },
        ]}
      />
      {data && data.unplanned.length > 0 && (
        <Card title={t('Signed in without a shift now')}>
          <ul className="mon-list">{data.unplanned.map((u) => <li key={u.userId}><span>{u.name}</span><b>{STATE[u.state] ?? u.state}</b></li>)}</ul>
        </Card>
      )}
    </>
  );
}

function Shifts({ week }: { week: string }) {
  const [data, setData] = useState<WorkforceWeek | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [who, setWho] = useState<string[]>([]);
  const [on, setOn] = useState<number[]>([0, 1, 2, 3, 4]);
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('18:00');

  const load = useCallback(() => api.get<WorkforceWeek>(`/workforce/week?from=${week}`).then((r) => { setData(r); setError(null); }).catch((e) => setError(errText(e, 'Could not load the shifts'))), [week]);
  useEffect(() => { setData(null); setDone(null); void load(); }, [load]);

  async function run(work: () => Promise<{ added: number; skipped: number }>) {
    setBusy(true); setError(null); setDone(null);
    try {
      const r = await work();
      setDone(r.skipped ? t('Shifts added: {added}. Left out because they run into a shift already there: {skipped}.', { added: r.added, skipped: r.skipped }) : t('Shifts added: {added}.', { added: r.added }));
      await load();
    } catch (e) { setError(errText(e, 'Could not add the shifts')); } finally { setBusy(false); }
  }
  function add(e: FormEvent) {
    e.preventDefault();
    void run(() => api.post('/workforce/shifts', { userIds: who, days: on.map((i) => addDays(week, i)), start, end }));
  }
  async function remove(id: string, label: string) {
    if (!(await confirmDialog({ title: t('Remove this shift?'), message: label, confirmLabel: t('Remove'), danger: true }))) return;
    try { await api.delete(`/workforce/shifts/${id}`); await load(); } catch (e) { setError(errText(e, 'Could not remove the shift')); }
  }
  const flip = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  return (
    <>
      {error && <Alert>{error}</Alert>}
      {done && <Alert tone="success">{done}</Alert>}
      <Card title={t('Add shifts')}>
        <form className="stack" onSubmit={add}>
          <fieldset className="wfm-pick">
            <legend>{t('Agents')}</legend>
            {data?.agents.map((a) => <label key={a.id} className="choice"><input type="checkbox" checked={who.includes(a.id)} onChange={() => setWho(flip(who, a.id))} />{' '}{a.name}</label>)}
          </fieldset>
          {data && data.agents.length > 1 && <div className="row"><Button type="button" size="small" variant="secondary" onClick={() => setWho(who.length === data.agents.length ? [] : data.agents.map((a) => a.id))}>{who.length === data.agents.length ? t('Clear all') : t('Choose all')}</Button></div>}
          <fieldset className="wfm-pick">
            <legend>{t('Days')}</legend>
            {Array.from({ length: 7 }, (_, i) => <label key={i} className="choice"><input type="checkbox" checked={on.includes(i)} onChange={() => setOn(flip(on, i))} />{' '}{dayName(addDays(week, i))}</label>)}
          </fieldset>
          <div className="row">
            <TextField label={t('From')} type="time" value={start} required onChange={(e) => setStart(e.target.value)} />
            <TextField label={t('To')} type="time" value={end} required onChange={(e) => setEnd(e.target.value)} />
          </div>
          <div className="row">
            <Button busy={busy} disabled={!who.length || !on.length || !start || !end || start === end}>{t('Add shifts')}</Button>
            <Button type="button" variant="secondary" disabled={busy} onClick={() => void run(() => api.post('/workforce/copy-week', { from: week }))}>{t('Copy the week before')}</Button>
          </div>
        </form>
      </Card>
      <DataTable
        rows={data?.agents ?? null}
        rowKey={(a) => a.id}
        empty={t('No one who takes calls yet.')}
        columns={[
          { key: 'a', header: t('Agent'), render: (a) => <strong>{a.name}</strong> },
          ...Array.from({ length: 7 }, (_, i) => {
            const day = addDays(week, i);
            return {
              key: day,
              header: dayName(day),
              render: (a: WorkforceWeek['agents'][number]) => {
                const mine = data?.shifts.filter((s) => s.userId === a.id && s.day === day) ?? [];
                return mine.length === 0 ? '—' : mine.map((s) => (
                  <button key={s.id} type="button" className="wfm-shift" aria-label={t('Remove the shift {name}', { name: `${a.name}, ${dayName(day)}, ${s.start} – ${s.end}` })} onClick={() => void remove(s.id, `${a.name}, ${dayName(day)}, ${s.start} – ${s.end}`)}>
                    {s.start}–{s.end} <span aria-hidden="true">×</span>
                  </button>
                ));
              },
            };
          }),
        ]}
      />
    </>
  );
}

function Forecast({ week }: { week: string }) {
  const { can } = useAuth();
  const [weeks, setWeeks] = useState('4');
  const [seconds, setSeconds] = useState('20');
  const [percent, setPercent] = useState('80');
  const [shrink, setShrink] = useState('30');
  const [day, setDay] = useState(0);
  const [data, setData] = useState<WorkforceForecast | null>(null);
  const [error, setError] = useState<string | null>(null);
  const query = `from=${week}&weeks=${weeks}&targetSeconds=${seconds}&targetPercent=${percent}&shrinkage=${shrink}`;

  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      api.get<WorkforceForecast>(`/workforce/forecast?${query}`).then((r) => { if (current) { setData(r); setError(null); } }).catch((e) => { if (current) setError(errText(e, 'Could not work out the forecast')); });
    }, 300);
    return () => { current = false; clearTimeout(timer); };
  }, [query]);

  async function download() {
    try { const { blob } = await api.download('GET', `/workforce/export?${query}`); saveBlob(blob, `workforce_${week}.xlsx`); } catch (e) { setError(errText(e, 'Could not download the file')); }
  }
  const chosen = data?.days[day];

  return (
    <>
      <Notice>{t('Calls and chats expected are the average for the same day and hour in past weeks. Agents needed also covers incoming calls answered within your target, and time away for breaks and leave.')}</Notice>
      {error && <Alert>{error}</Alert>}
      <form className="inline-form" onSubmit={(e) => e.preventDefault()}>
        <SelectField label={t('Weeks of history')} value={weeks} onChange={(e) => setWeeks(e.target.value)} options={['1', '2', '4', '8', '12'].map((v) => ({ value: v, label: v }))} />
        <TextField label={t('Answer within (seconds)')} type="number" min={1} max={3600} value={seconds} onChange={(e) => setSeconds(e.target.value)} />
        <TextField label={t('For this share of callers (%)')} type="number" min={1} max={99} value={percent} onChange={(e) => setPercent(e.target.value)} />
        <TextField label={t('Time away (%)')} type="number" min={0} max={80} value={shrink} onChange={(e) => setShrink(e.target.value)} />
      </form>
      <div className="seg page-tabs" role="group" aria-label={t('Day')}>
        {Array.from({ length: 7 }, (_, i) => <button key={i} type="button" aria-pressed={day === i} onClick={() => setDay(i)}>{dayName(addDays(week, i))}</button>)}
      </div>
      <DataTable
        rows={data ? chosen?.hours ?? [] : null}
        rowKey={(h) => String(h.hour)}
        empty={t('Nothing expected and nobody planned on this day.')}
        columns={[
          { key: 'h', header: t('Hour'), render: (h) => `${String(h.hour).padStart(2, '0')}:00` },
          { key: 'c', header: t('Calls expected'), render: (h) => h.calls },
          { key: 'm', header: t('Chats expected'), render: (h) => h.chats },
          { key: 'r', header: t('Agents needed'), render: (h) => h.required },
          { key: 'p', header: t('Agents planned'), render: (h) => h.planned },
          { key: 'g', header: t('Cover'), render: (h) => (h.planned < h.required ? <Badge tone="off">{t('{n} short', { n: h.required - h.planned })}</Badge> : h.planned > h.required ? <Badge>{t('{n} spare', { n: h.planned - h.required })}</Badge> : <Badge tone="ok">{t('Covered')}</Badge>) },
        ]}
      />
      {data && <p className="hint">{t('A call is counted as {call} seconds with after-call work, and a chat as {chat} seconds.', { call: data.callSeconds, chat: data.chatSeconds })}</p>}
      {can('reports:export') && <div className="row"><Button variant="secondary" onClick={() => void download()}>{t('Download Excel')}</Button></div>}
    </>
  );
}
