import { FormEvent, useEffect, useState } from 'react';
import { t as tr } from '../i18n';
import { Link } from 'react-router-dom';
import { Alert, Button, Card, DataTable, PageHeader, SelectField } from '@dialer/ui';
import { AttentionStrip } from '../components/AttentionStrip';
import { AlarmLimitsForm } from '../components/ReportSettingsForms';
import type { ChatStats, MonitorAgent } from '@dialer/shared-types';
import { api } from '../api/client';
import { errText } from '../components/kit';
import { clock, DEFAULT_LIMITS, LIMITED_STATES, Limits, levelOf, loadLimits, saveLimits, secondsSince, STATE_LABEL } from '../monitor/levels';
import { useOverview } from '../monitor/useOverview';

const MINUTES = [{ value: '15', label: tr('15 minutes') }, { value: '60', label: tr('1 hour') }, { value: '240', label: tr('4 hours') }, { value: '480', label: tr('8 hours') }];

/** The floor at a glance: who is doing what and for how long, how the day is going, and a message to every agent. */
export function SupervisorPage() {
  const { data, error, skew, now } = useOverview();
  const [limits, setLimits] = useState<Limits>(loadLimits);
  const [message, setMessage] = useState('');
  const [minutes, setMinutes] = useState('60');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // web chat: how many are waiting and how many are open (shown only when chat has been used)
  const [chat, setChat] = useState<ChatStats | null>(null);
  useEffect(() => {
    const load = () => { if (!document.hidden) api.get<ChatStats>('/chat/stats?days=1').then(setChat).catch(() => undefined); };
    load();
    const timer = setInterval(load, 10_000);
    return () => clearInterval(timer);
  }, []);

  const t = data?.totals;
  const working = data?.agents.length ?? 0;

  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setProblem(null);
    try { await api.post('/monitor/broadcast', { message, minutes: Number(minutes) }); setMessage(''); } catch (err) { setProblem(errText(err, 'Could not send the message')); } finally { setBusy(false); }
  }
  async function clear(id: string) {
    try { await api.delete(`/monitor/broadcast/${id}`); } catch (err) { setProblem(errText(err, 'Could not clear the message')); }
  }
  function change(state: (typeof LIMITED_STATES)[number], key: 'warn' | 'alert', minutesValue: string) {
    const n = Number(minutesValue);
    if (!Number.isFinite(n) || n <= 0) return;
    const cur = limits[state] ?? DEFAULT_LIMITS[state]!;
    const next = { ...limits, [state]: { ...cur, [key]: Math.round(n * 60) } };
    setLimits(next); saveLimits(next);
  }

  const since = (a: MonitorAgent) => secondsSince(a.since, now, skew);

  return (
    <>
      <PageHeader title={tr('Supervisor Console')} actions={<Link className="btn secondary" to="/wallboard" target="_blank" rel="noopener">{tr('Open wallboard')}</Link>} />
      <AttentionStrip />
      <Card className="stack"><AlarmLimitsForm /></Card>
      {(error || problem) && <Alert>{error ?? problem}</Alert>}
      <div className="stats">
        <div className="stat"><div className="hint">{tr('Agents working')}</div><div className="stat-value">{data ? working : '…'}</div></div>
        <div className="stat ok"><div className="hint">{tr('Available')}</div><div className="stat-value">{data ? data.byState.available ?? 0 : '…'}</div></div>
        <div className="stat"><div className="hint">{tr('On calls now')}</div><div className="stat-value">{t?.activeCalls ?? '…'}</div></div>
        <div className="stat"><div className="hint">{tr('Calls today')}</div><div className="stat-value">{t?.callsToday ?? '…'}</div></div>
        <div className="stat"><div className="hint">{tr('Answered')}</div><div className="stat-value">{t?.answeredToday ?? '…'}</div></div>
        <div className="stat off"><div className="hint">{tr('Missed inbound')}</div><div className="stat-value">{t?.missedToday ?? '…'}</div></div>
        <div className="stat"><div className="hint">{tr('Average talk time')}</div><div className="stat-value">{t ? clock(t.avgTalkSeconds) : '…'}</div></div>
        {chat && (chat.chats > 0 || chat.waitingNow > 0 || chat.activeNow > 0) && <>
          <div className={`stat${chat.waitingNow > 0 ? ' off' : ''}`}><div className="hint">{tr('Chats waiting')}</div><div className="stat-value">{chat.waitingNow}</div></div>
          <div className="stat"><div className="hint">{tr('Chats open')}</div><div className="stat-value">{chat.activeNow}</div></div>
        </>}
      </div>

      <Card title={tr('Agents')} className="stack">
        <DataTable
          rows={data?.agents ?? null}
          rowKey={(a) => a.userId}
          empty={tr('Nobody is logged in to the Agent Console.')}
          columns={[
            { key: 'n', header: tr('Agent'), render: (a) => <><strong>{a.displayName}</strong>{a.teamName && <div className="hint">{a.teamName}</div>}</> },
            { key: 's', header: tr('State'), render: (a) => <span className={`mon-state lvl-${levelOf(a.state, since(a), limits)}`}>{tr(STATE_LABEL[a.state] ?? a.state)}</span> },
            { key: 't', header: tr('For'), render: (a) => <span className={`mon-time lvl-${levelOf(a.state, since(a), limits)}`}>{clock(since(a))}</span> },
            { key: 'c', header: tr('Call'), render: (a) => (a.onCall ? <span lang="mul">{a.onCall.direction === 'inbound' ? tr('From') : tr('To')} {a.onCall.number}</span> : <span className="hint">—</span>) },
            { key: 'o', header: tr('Last outcome'), render: (a) => (a.lastOutcome ? <>{a.lastOutcome.name}<div className="hint">{clock(secondsSince(a.lastOutcome.at, now, skew))} {tr('ago')}</div></> : <span className="hint">—</span>) },
            { key: 'd', header: tr('Calls today'), render: (a) => tr('{calls} ({answered} answered)', { calls: a.callsToday, answered: a.answeredToday }) },
            { key: 'k', header: tr('Talk time'), render: (a) => clock(a.talkSecondsToday) },
          ]}
        />
        <details className="mon-limits">
          <summary>{tr('Colour limits (kept on this device)')}</summary>
          <p className="hint">{tr('A state turns amber, then red, when an agent has been in it this many minutes.')}</p>
          <div className="mon-limit-grid">
            {LIMITED_STATES.map((s) => (
              <div key={s}>
                <b>{tr(STATE_LABEL[s] ?? s)}</b>
                <label>{tr('Amber after')} <input type="number" min={0.5} step={0.5} value={(limits[s]?.warn ?? 0) / 60} onChange={(e) => change(s, 'warn', e.target.value)} /> {tr('min')}</label>
                <label>{tr('Red after')} <input type="number" min={0.5} step={0.5} value={(limits[s]?.alert ?? 0) / 60} onChange={(e) => change(s, 'alert', e.target.value)} /> {tr('min')}</label>
              </div>
            ))}
          </div>
        </details>
      </Card>

      <div className="mon-two">
        <Card title={tr('Call outcomes today')} className="stack">
          {!data ? <p className="hint">{tr('Loading…')}</p> : data.outcomes.length === 0 ? <p className="hint" style={{ margin: 0 }}>{tr('No outcome has been recorded yet today.')}</p> : (
            <ul className="mon-list">{data.outcomes.map((o) => <li key={o.name}><span>{o.name}</span><b>{o.count}</b></li>)}</ul>
          )}
        </Card>
        <Card title={tr('Running campaigns')} className="stack">
          {!data ? <p className="hint">{tr('Loading…')}</p> : data.campaigns.length === 0 ? <p className="hint" style={{ margin: 0 }}>{tr('No campaign is running.')}</p> : (
            <ul className="mon-list">{data.campaigns.map((c) => (
              <li key={c.id}><span>{c.name}<span className="hint"> · {tr('{n} outcomes today', { n: c.outcomesToday })}</span><span className="hint">{tr('· {unassigned} not yet given out · {callbacksWaiting} callbacks · {waiting} waiting', { unassigned: c.unassigned, callbacksWaiting: c.callbacksWaiting, waiting: c.waiting })}</span></span><b>{c.callable}</b></li>
            ))}</ul>
          )}
          <p className="hint" style={{ marginBottom: 0 }}>{tr('The number is how many leads can be called now.')}</p>
        </Card>
      </div>

      <Card title={tr('Message to agents')} className="stack">
        {data?.broadcast && (
          <div className="mon-sent">
            <span lang="mul">{data.broadcast.message}</span>
            <Button size="small" variant="secondary" onClick={() => void clear(data.broadcast!.id)}>{tr('Clear it')}</Button>
          </div>
        )}
        <form className="stack" onSubmit={send} noValidate style={{ maxWidth: 640 }}>
          <div className="field">
            <label htmlFor="mon-msg">{tr('Message (shown on every agent\'s screen)')}</label>
            <textarea id="mon-msg" rows={2} maxLength={300} value={message} onChange={(e) => setMessage(e.target.value)} />
          </div>
          <SelectField label={tr('Keep it on screen for')} value={minutes} onChange={(e) => setMinutes(e.target.value)} options={MINUTES} />
          <div className="row"><Button busy={busy} disabled={message.trim().length < 2}>{tr('Send to agents')}</Button></div>
        </form>
      </Card>
    </>
  );
}
