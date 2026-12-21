import { FormEvent, useEffect, useState } from 'react';
import { Alert, Button, Card, PageHeader, SelectField, TextField } from '@dialer/ui';
import type { ChatBotNode, ChatCanned, ChatSettings, ChatStats } from '@dialer/shared-types';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { errText, Notice } from '../components/kit';
import { clock } from '../monitor/levels';
import { t } from '../i18n';

const DAYS = [{ value: '7', label: t('Last 7 days') }, { value: '30', label: t('Last 30 days') }, { value: '90', label: t('Last 90 days') }];
const num = (v: string) => (v.trim() === '' ? NaN : Number(v));
const MAX_DEPTH = 3;
const blank = (): ChatBotNode => ({ label: '', reply: '', handoff: false, children: [] });

/** The bot's menu as an editable tree: options with a reply, options under them (three levels), and options that pass the chat to an agent. */
function BotOptions({ nodes, onChange, depth = 1 }: { nodes: ChatBotNode[]; onChange: (n: ChatBotNode[]) => void; depth?: number }) {
  const set = (i: number, patch: Partial<ChatBotNode>) => onChange(nodes.map((n, k) => (k === i ? { ...n, ...patch } : n)));
  const move = (i: number, by: -1 | 1) => { const to = i + by; if (to < 0 || to >= nodes.length) return; const next = [...nodes]; [next[i], next[to]] = [next[to], next[i]]; onChange(next); };
  return (
    <div className="bot-tree">
      {nodes.map((n, i) => (
        <div key={i} className="bot-node stack">
          <TextField label={depth === 1 ? t('Option the visitor can pick') : t('Option under it')} value={n.label} maxLength={80} onChange={(e) => set(i, { label: e.target.value })} />
          <div className="field"><label htmlFor={`bot-r-${depth}-${i}`}>{t('The bot answers')}</label><textarea id={`bot-r-${depth}-${i}`} rows={2} maxLength={1000} value={n.reply} onChange={(e) => set(i, { reply: e.target.value })} /></div>
          <label className="choice"><input type="checkbox" checked={n.handoff} onChange={(e) => set(i, { handoff: e.target.checked, children: e.target.checked ? [] : n.children })} />{' '}{t('Then pass the chat to an agent')}</label>
          {!n.handoff && depth < MAX_DEPTH && <BotOptions nodes={n.children} depth={depth + 1} onChange={(children) => set(i, { children })} />}
          <div className="row">
            <Button size="small" variant="secondary" disabled={i === 0} aria-label={t('Move up')} onClick={() => move(i, -1)}>{t('Up')}</Button>
            <Button size="small" variant="secondary" disabled={i === nodes.length - 1} aria-label={t('Move down')} onClick={() => move(i, 1)}>{t('Down')}</Button>
            <Button size="small" variant="danger" onClick={() => onChange(nodes.filter((_, k) => k !== i))}>{t('Remove')}</Button>
          </div>
        </div>
      ))}
      {nodes.length < 12 && <div className="row"><Button size="small" variant="secondary" onClick={() => onChange([...nodes, blank()])}>{depth === 1 ? t('Add an option') : t('Add an option under this one')}</Button></div>}
    </div>
  );
}

/** Switch web chat on, set its hours and target, write the ready-made replies, get the line for the website, and see the figures. */
export function ChatSettingsPage() {
  const { me } = useAuth();
  const [s, setS] = useState<ChatSettings | null>(null);
  const [canned, setCanned] = useState<{ title: string; body: string }[] | null>(null);
  const [bot, setBot] = useState<ChatBotNode[] | null>(null);
  const [days, setDays] = useState('7');
  const [stats, setStats] = useState<ChatStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<ChatSettings>('/chat/settings').then(setS).catch((e) => setError(errText(e, 'Could not load the settings')));
    api.get<ChatBotNode[]>('/chat/bot').then(setBot).catch(() => setBot([]));
    api.get<ChatCanned[]>('/chat/canned').then((list) => setCanned(list.map(({ title, body }) => ({ title, body })))).catch(() => setCanned([]));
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

  async function saveBot() {
    setBusy(true); setError(null); setSaved(null);
    try { setBot(await api.put<ChatBotNode[]>('/chat/bot', { items: bot })); setSaved('The bot\'s options are saved.'); } catch (err) { setError(errText(err, 'Could not save the bot')); } finally { setBusy(false); }
  }

  return (
    <>
      <PageHeader title={t('Web Chat')} />
      <Notice>{t('Visitors chat with your agents from a button on your website. The chat runs on this system only: nothing is sent to another service. Agents answer under Calling, Chats. A visitor\'s name, contact and messages are kept for 90 days.')}</Notice>
      {error && <Alert>{error}</Alert>}
      {saved && <Alert tone="success">{saved}</Alert>}
      {s && (
        <Card title={t('Settings')} className="stack">
          <form className="stack" onSubmit={save} noValidate style={{ maxWidth: 640 }}>
            <label className="choice"><input type="checkbox" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} />{' '}{t('Chat is on')}</label>
            <TextField label={t('Welcome message (when agents are online)')} value={s.welcomeMessage} maxLength={300} onChange={(e) => setS({ ...s, welcomeMessage: e.target.value })} />
            <TextField label={t('Message when nobody is online (visitors may still leave a message)')} value={s.offlineMessage} maxLength={300} onChange={(e) => setS({ ...s, offlineMessage: e.target.value })} />
            <div className="row">
              <TextField label={t('Chat hours from')} type="time" value={s.hoursStart ?? ''} onChange={(e) => setS({ ...s, hoursStart: e.target.value || null })} />
              <TextField label="until" type="time" value={s.hoursEnd ?? ''} onChange={(e) => setS({ ...s, hoursEnd: e.target.value || null })} />
            </div>
            <div className="row">
              <TextField label={t('First reply within (seconds)')} type="number" min={10} max={3600} value={s.firstReplySeconds} onChange={(e) => setS({ ...s, firstReplySeconds: num(e.target.value) })} />
              <TextField label={t('Most chats for one agent')} type="number" min={1} max={10} value={s.maxChatsPerAgent} onChange={(e) => setS({ ...s, maxChatsPerAgent: num(e.target.value) })} />
            </div>
            <TextField label={t('Pass a chat back to the queue after (seconds, 0 is off)')} type="number" min={0} max={3600} value={s.escalateSeconds} hint={t('When an agent has not replied within this time, another agent can take the chat. At least 30 seconds.')} onChange={(e) => setS({ ...s, escalateSeconds: num(e.target.value) })} />
            <label className="choice"><input type="checkbox" checked={s.botEnabled} onChange={(e) => setS({ ...s, botEnabled: e.target.checked })} />{' '}{t('A bot answers first, from the options below (save the options before switching it on)')}</label>
            <TextField label={t('End a silent chat after (minutes)')} type="number" min={5} max={240} value={s.idleMinutes} hint={t('The visitor is warned two minutes before.')} onChange={(e) => setS({ ...s, idleMinutes: num(e.target.value) })} />
            <label className="choice"><input type="checkbox" checked={s.callbackEnabled} onChange={(e) => setS({ ...s, callbackEnabled: e.target.checked })} />{' '}{t('Visitors can ask to be called. The request appears under Callbacks.')}</label>
            <label className="choice"><input type="checkbox" checked={s.selectorEnabled} onChange={(e) => setS({ ...s, selectorEnabled: e.target.checked })} />{' '}{t('The chat window first asks how the visitor wants to reach you, and says how long a chat may take')}</label>
            {s.selectorEnabled && (
              <div className="row">
                <TextField label={t('Hide chat while the wait is longer than (minutes, 0 never hides)')} type="number" min={0} max={240} value={s.hideChatMinutes} hint={t('Needs call requests switched on, so visitors can still reach you.')} onChange={(e) => setS({ ...s, hideChatMinutes: num(e.target.value) })} />
                <label className="choice"><input type="checkbox" checked={s.callFirst} onChange={(e) => setS({ ...s, callFirst: e.target.checked })} />{' '}{t('Show "call me" before chat')}</label>
              </div>
            )}
            <div className="row"><Button busy={busy}>{t('Save settings')}</Button></div>
          </form>
        </Card>
      )}
      <Card title={t('Add chat to your website')} className="stack">
        <p className="hint" style={{ margin: 0 }}>{t('Put this line on every page where the chat button should appear, just before the closing body tag.')}</p>
        <textarea readOnly rows={2} value={snippet} aria-label={t('Line for your website')} onFocus={(e) => e.currentTarget.select()} />
        <div className="row"><Button variant="secondary" onClick={() => void navigator.clipboard?.writeText(snippet)}>{t('Copy')}</Button></div>
      </Card>
      <Card title={t('Chat bot options')} className="stack">
        <p className="hint" style={{ margin: 0 }}>{t('The bot has no AI. A visitor picks an option, or writes words that match one, and gets the answer you wrote. Visitors can always ask for an agent. You can type the word')}{' '}<b>menu</b>{' '}{t('to go back.')}</p>
        {bot && <BotOptions nodes={bot} onChange={setBot} />}
        <div className="row"><Button busy={busy} onClick={() => void saveBot()}>{t('Save options')}</Button></div>
      </Card>
      <Card title={t('Ready-made replies')} className="stack">
        {canned?.map((c, i) => (
          <div key={i} className="stack" style={{ maxWidth: 640 }}>
            <TextField label={t('Title')} value={c.title} maxLength={60} onChange={(e) => setCanned(canned.map((x, n) => (n === i ? { ...x, title: e.target.value } : x)))} />
            <div className="field"><label htmlFor={`cn-${i}`}>{t('Reply')}</label><textarea id={`cn-${i}`} rows={2} maxLength={500} value={c.body} onChange={(e) => setCanned(canned.map((x, n) => (n === i ? { ...x, body: e.target.value } : x)))} /></div>
            <div className="row"><Button size="small" variant="danger" onClick={() => setCanned(canned.filter((_, n) => n !== i))}>{t('Remove')}</Button></div>
          </div>
        ))}
        <div className="row">
          <Button variant="secondary" disabled={(canned?.length ?? 0) >= 50} onClick={() => setCanned([...(canned ?? []), { title: '', body: '' }])}>{t('Add a reply')}</Button>
          <Button busy={busy} onClick={() => void saveCanned()}>{t('Save replies')}</Button>
        </div>
      </Card>
      <Card title={t('Chat figures')} className="stack">
        <SelectField label={t('Show')} value={days} onChange={(e) => setDays(e.target.value)} options={DAYS} />
        {stats && (
          <>
            <div className="stats">
              <div className="stat"><div className="hint">{t('Chats')}</div><div className="stat-value">{stats.chats}</div></div>
              <div className="stat"><div className="hint">{t('Answered')}</div><div className="stat-value">{stats.answered}</div></div>
              <div className="stat off"><div className="hint">{t('Never answered')}</div><div className="stat-value">{stats.unanswered}</div></div>
              <div className="stat"><div className="hint">{t('Average first reply')}</div><div className="stat-value">{stats.averageFirstReplySeconds === null ? '—' : clock(stats.averageFirstReplySeconds)}</div></div>
              <div className="stat ok"><div className="hint">{t('First reply within {firstReplySeconds}s', { firstReplySeconds: stats.firstReplySeconds })}</div><div className="stat-value">{stats.slaMetPercent === null ? '—' : `${stats.slaMetPercent}%`}</div></div>
              <div className="stat"><div className="hint">{t('Average rating ({rated} rated)', { rated: stats.rated })}</div><div className="stat-value">{stats.averageRating ?? '—'}</div></div>
              {stats.escalateSeconds > 0 && <div className="stat off"><div className="hint">{t('Passed back to the queue')}</div><div className="stat-value">{stats.escalated}</div></div>}
            </div>
            {stats.agents.length > 0 && (
              <ul className="mon-list">{stats.agents.map((a) => <li key={a.userId}><span>{a.name}<span className="hint"> · {a.averageFirstReplySeconds === null ? t('no reply yet') : t('first reply {n}', { n: clock(a.averageFirstReplySeconds) })}{a.averageRating ? ' · ' + t('rated {averageRating}', { averageRating: a.averageRating }) : ''}</span></span><b>{a.chats}</b></li>)}</ul>
            )}
          </>
        )}
      </Card>
    </>
  );
}
