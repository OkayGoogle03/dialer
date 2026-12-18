import { FormEvent, useEffect, useState } from 'react';
import { Alert, Button, Card, PageHeader, SelectField, TextField } from '@dialer/ui';
import type { ChatCanned, ChatSettings, ChatStats } from '@dialer/shared-types';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { errText, Notice } from '../components/kit';
import { clock } from '../monitor/levels';

const DAYS = [{ value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }];
const num = (v: string) => (v.trim() === '' ? NaN : Number(v));

/** Switch web chat on, set its hours and target, write the ready-made replies, get the line for the website, and see the figures. */
export function ChatSettingsPage() {
  const { me } = useAuth();
  const [s, setS] = useState<ChatSettings | null>(null);
  const [canned, setCanned] = useState<{ title: string; body: string }[] | null>(null);
  const [days, setDays] = useState('7');
  const [stats, setStats] = useState<ChatStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<ChatSettings>('/chat/settings').then(setS).catch((e) => setError(errText(e, 'Could not load the settings')));
    api.get<{ canned: ChatCanned[] }>('/chat/inbox').then((b) => setCanned(b.canned.map(({ title, body }) => ({ title, body })))).catch(() => setCanned([]));
  }, []);
  useEffect(() => { api.get<ChatStats>(`/chat/stats?days=${days}`).then(setStats).catch(() => setStats(null)); }, [days]);

  const snippet = `<script src="${location.origin}/chat.js" data-company="${me?.tenant.slug ?? ''}" async></script>`;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!s) return;
    setBusy(true); setError(null); setSaved(null);
    try { setS(await api.put<ChatSettings>('/chat/settings', s)); setSaved('Settings saved.'); } catch (err) { setError(errText(err, 'Could not save')); } finally { setBusy(false); }
  }
  async function saveCanned() {
    setBusy(true); setError(null); setSaved(null);
    try { await api.put('/chat/canned', { items: canned }); setSaved('Ready-made replies saved.'); } catch (err) { setError(errText(err, 'Could not save the replies')); } finally { setBusy(false); }
  }

  return (
    <>
      <PageHeader title="Web Chat" />
      <Notice>Visitors chat with your agents from a button on your website. The chat runs on this system only: nothing is sent to another service. Agents answer under Calling, Chats. A visitor's name, contact and messages are kept for 90 days.</Notice>
      {error && <Alert>{error}</Alert>}
      {saved && <Alert tone="success">{saved}</Alert>}
      {s && (
        <Card title="Settings" className="stack">
          <form className="stack" onSubmit={save} noValidate style={{ maxWidth: 640 }}>
            <label className="choice"><input type="checkbox" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} /> Chat is on</label>
            <TextField label="Welcome message (when agents are online)" value={s.welcomeMessage} maxLength={300} onChange={(e) => setS({ ...s, welcomeMessage: e.target.value })} />
            <TextField label="Message when nobody is online (visitors may still leave a message)" value={s.offlineMessage} maxLength={300} onChange={(e) => setS({ ...s, offlineMessage: e.target.value })} />
            <div className="row">
              <TextField label="Chat hours from" type="time" value={s.hoursStart ?? ''} onChange={(e) => setS({ ...s, hoursStart: e.target.value || null })} />
              <TextField label="until" type="time" value={s.hoursEnd ?? ''} onChange={(e) => setS({ ...s, hoursEnd: e.target.value || null })} />
            </div>
            <div className="row">
              <TextField label="First reply within (seconds)" type="number" min={10} max={3600} value={s.firstReplySeconds} onChange={(e) => setS({ ...s, firstReplySeconds: num(e.target.value) })} />
              <TextField label="Most chats for one agent" type="number" min={1} max={10} value={s.maxChatsPerAgent} onChange={(e) => setS({ ...s, maxChatsPerAgent: num(e.target.value) })} />
            </div>
            <div className="row"><Button busy={busy}>Save settings</Button></div>
          </form>
        </Card>
      )}
      <Card title="Add chat to your website" className="stack">
        <p className="hint" style={{ margin: 0 }}>Put this line on every page where the chat button should appear, just before the closing body tag.</p>
        <textarea readOnly rows={2} value={snippet} aria-label="Line for your website" onFocus={(e) => e.currentTarget.select()} />
        <div className="row"><Button variant="secondary" onClick={() => void navigator.clipboard?.writeText(snippet)}>Copy</Button></div>
      </Card>
      <Card title="Ready-made replies" className="stack">
        {canned?.map((c, i) => (
          <div key={i} className="stack" style={{ maxWidth: 640 }}>
            <TextField label="Title" value={c.title} maxLength={60} onChange={(e) => setCanned(canned.map((x, n) => (n === i ? { ...x, title: e.target.value } : x)))} />
            <div className="field"><label htmlFor={`cn-${i}`}>Reply</label><textarea id={`cn-${i}`} rows={2} maxLength={500} value={c.body} onChange={(e) => setCanned(canned.map((x, n) => (n === i ? { ...x, body: e.target.value } : x)))} /></div>
            <div className="row"><Button size="small" variant="danger" onClick={() => setCanned(canned.filter((_, n) => n !== i))}>Remove</Button></div>
          </div>
        ))}
        <div className="row">
          <Button variant="secondary" disabled={(canned?.length ?? 0) >= 50} onClick={() => setCanned([...(canned ?? []), { title: '', body: '' }])}>Add a reply</Button>
          <Button busy={busy} onClick={() => void saveCanned()}>Save replies</Button>
        </div>
      </Card>
      <Card title="Chat figures" className="stack">
        <SelectField label="Show" value={days} onChange={(e) => setDays(e.target.value)} options={DAYS} />
        {stats && (
          <>
            <div className="stats">
              <div className="stat"><div className="hint">Chats</div><div className="stat-value">{stats.chats}</div></div>
              <div className="stat"><div className="hint">Answered</div><div className="stat-value">{stats.answered}</div></div>
              <div className="stat off"><div className="hint">Never answered</div><div className="stat-value">{stats.unanswered}</div></div>
              <div className="stat"><div className="hint">Average first reply</div><div className="stat-value">{stats.averageFirstReplySeconds === null ? '—' : clock(stats.averageFirstReplySeconds)}</div></div>
              <div className="stat ok"><div className="hint">First reply within {stats.firstReplySeconds}s</div><div className="stat-value">{stats.slaMetPercent === null ? '—' : `${stats.slaMetPercent}%`}</div></div>
              <div className="stat"><div className="hint">Average rating ({stats.rated} rated)</div><div className="stat-value">{stats.averageRating ?? '—'}</div></div>
            </div>
            {stats.agents.length > 0 && (
              <ul className="mon-list">{stats.agents.map((a) => <li key={a.userId}><span>{a.name}<span className="hint"> · {a.averageFirstReplySeconds === null ? 'no reply yet' : `first reply ${clock(a.averageFirstReplySeconds)}`}{a.averageRating ? ` · rated ${a.averageRating}` : ''}</span></span><b>{a.chats}</b></li>)}</ul>
            )}
          </>
        )}
      </Card>
    </>
  );
}
