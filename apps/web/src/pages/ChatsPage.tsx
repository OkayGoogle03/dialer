import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { Alert, Badge, Button, Card, PageHeader } from '@dialer/ui';
import type { ChatInbox, ChatInboxItem, ChatMessageView, ChatThread } from '@dialer/shared-types';
import { api, saveBlob } from '../api/client';
import { errText } from '../components/kit';
import type { ChatCustomer } from '@dialer/shared-types';
import { CustomerTimeline } from './CustomerOverview';
import { CoBrowse } from '../components/CoBrowse';

/** Messages not shown yet. Two requests can overlap and bring the same messages twice. */
export const addNew = (shown: ChatMessageView[], got: ChatMessageView[]) => { const seen = new Set(shown.map((m) => m.seq)); return [...shown, ...got.filter((m) => !seen.has(m.seq))]; };

const ago = (iso: string) => { const s = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000)); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h`; };

/** The agent's chats: who is waiting, the conversations they are in (several at once), and ready-made replies. */
export function ChatsPage() {
  const [box, setBox] = useState<ChatInbox | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (document.hidden) return;
    api.get<ChatInbox>('/chat/inbox').then((b) => { setBox(b); setError(null); }).catch((e) => setError(errText(e, 'Could not load the chats')));
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 3000);
    document.addEventListener('visibilitychange', load);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', load); };
  }, [load]);

  // the chat shown follows what is still the agent's
  useEffect(() => { if (box && open && !box.mine.some((m) => m.id === open)) setOpen(box.mine[0]?.id ?? null); else if (box && !open && box.mine.length) setOpen(box.mine[0].id); }, [box, open]);

  async function take(c: ChatInboxItem) {
    try { await api.post(`/chat/sessions/${c.id}/take`); setOpen(c.id); load(); } catch (e) { setError(errText(e, 'Could not take the chat')); load(); }
  }

  return (
    <>
      <PageHeader title={t('Chats')} />
      {error && <Alert>{error}</Alert>}
      {box && !box.enabled && <Alert tone="success">{t('Web chat is switched off for your company. An administrator can turn it on under Administration, Web Chat.')}</Alert>}
      <div className="chats">
        <aside className="chats-list" aria-label={t('Chats')}>
          <h3>{t('Waiting (')}{box?.waiting.length ?? 0})</h3>
          {box?.waiting.length === 0 && <p className="hint">{t('Nobody is waiting.')}</p>}
          {box?.waiting.map((c) => (
            <div key={c.id} className="chats-item">
              <div><b>{c.visitorName}</b> <span className="hint">· {ago(c.startedAt)}</span> {c.escalated && <Badge tone="off">{t('Passed back')}</Badge>} {c.overSla && <Badge tone="off">{t('Late')}</Badge>}</div>
              <div className="hint" lang="mul">{c.preview}</div>
              <Button size="small" onClick={() => void take(c)}>{t('Take')}</Button>
            </div>
          ))}
          <h3>{t('My chats (')}{box?.mine.length ?? 0}{' '}{t('of')}{' '}{box?.maxChats ?? 0})</h3>
          {box?.mine.length === 0 && <p className="hint">{t('You have no chat open.')}</p>}
          {box?.mine.map((c) => (
            <button key={c.id} type="button" className={`chats-item pick${open === c.id ? ' on' : ''}`} onClick={() => setOpen(c.id)}>
              <div><b>{c.visitorName}</b> {c.needsReply && <span className="chats-dot" aria-label={t('Needs a reply')} />}</div>
              <div className="hint" lang="mul">{c.preview}</div>
            </button>
          ))}
        </aside>
        {open && box ? <Conversation key={open} id={open} box={box} onEnded={load} /> : <Card title={t('Conversation')}><p className="hint" style={{ margin: 0 }}>{t('Take a waiting chat, or open one of yours.')}</p></Card>}
      </div>
    </>
  );
}

/** Who this visitor already is to the company. Shows nothing when no lead matches, or the person may not see leads. */
function VisitorHistory({ id }: { id: string }) {
  const [c, setC] = useState<ChatCustomer | null>(null);
  useEffect(() => { api.get<ChatCustomer>(`/leads/by-chat/${id}`).then(setC).catch(() => setC(null)); }, [id]);
  if (!c?.lead || !c.view) return null;
  return (
    <details className="chats-customer">
      <summary>{t('Known customer: {name}', { name: c.lead.name })}</summary>
      <CustomerTimeline v={c.view} />
    </details>
  );
}

function Conversation({ id, box, onEnded }: { id: string; box: ChatInbox; onEnded: () => void }) {
  const [thread, setThread] = useState<ChatThread | null>(null);
  const [messages, setMessages] = useState<ChatMessageView[]>([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const last = useRef(0);
  const lastTyped = useRef(0);
  const log = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  const poll = useCallback(async () => {
    if (document.hidden) return;
    try {
      const t = await api.get<ChatThread>(`/chat/sessions/${id}/messages?after=${last.current}`);
      setThread(t);
      if (t.messages.length) { last.current = Math.max(last.current, t.messages[t.messages.length - 1].seq); setMessages((m) => addNew(m, t.messages)); }
    } catch (e) { setError(errText(e, 'Could not load the conversation')); }
  }, [id]);
  useEffect(() => { void poll(); const t = setInterval(poll, 2000); return () => clearInterval(t); }, [poll]);
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }); }, [messages.length]);

  function type(text: string) {
    setDraft(text);
    if (!text || Date.now() - lastTyped.current < 3000) return;
    lastTyped.current = Date.now();
    api.post(`/chat/sessions/${id}/typing`).catch(() => undefined);
  }

  async function send(e?: FormEvent) {
    e?.preventDefault();
    if (!draft.trim()) return;
    const text = draft;
    setDraft(''); setError(null);
    try { await api.post(`/chat/sessions/${id}/messages`, { body: text }); void poll(); } catch (err) { setDraft(text); setError(errText(err, 'Could not send')); }
  }
  async function attach(file: File | undefined) {
    if (!file) return;
    setError(null);
    try { await api.upload(`/chat/sessions/${id}/files`, file); void poll(); } catch (err) { setError(errText(err, 'Could not send the file')); } finally { if (picker.current) picker.current.value = ''; }
  }
  async function download(fileId: string, name: string) {
    try { const { blob } = await api.download('GET', `/chat/sessions/${id}/files/${fileId}`); saveBlob(blob, name); } catch (err) { setError(errText(err, 'Could not download the file')); }
  }
  async function end() {
    try { await api.post(`/chat/sessions/${id}/close`); onEnded(); void poll(); } catch (err) { setError(errText(err, 'Could not end the chat')); }
  }

  const closed = thread?.status === 'closed';
  return (
    <Card title={thread?.visitorName ?? t('Conversation')} className="chats-thread">
      {thread && <p className="hint" style={{ margin: '0 0 8px' }}>{[thread.visitorContact, thread.pageUrl].filter(Boolean).join(' · ') || t('No contact given')}{thread.rating ? ' · ' + t('rated {rating} of 5', { rating: thread.rating }) : ''}</p>}
      {thread && (thread.pageTitle || thread.referrer || thread.language || Object.keys(thread.context ?? {}).length > 0) && (
        <p className="hint chats-ctx">
          {thread.pageTitle && <span>{t('Page: {pageTitle}', { pageTitle: thread.pageTitle })}</span>}
          {thread.referrer && <span>{t('Came from: {referrer}', { referrer: thread.referrer })}</span>}
          {thread.language && <span>{t('Language: {language}', { language: thread.language })}</span>}
          {Object.entries(thread.context ?? {}).map(([k, v]) => <span key={k}>{k}: {v}</span>)}
        </p>
      )}
      <VisitorHistory id={id} />
      {thread?.status === 'active' && <CoBrowse id={id} />}
      {thread?.escalated && <Alert tone="success">{t('This chat was passed back to the queue once because it was not answered in time.')}</Alert>}
      {error && <Alert>{error}</Alert>}
      <div className="chats-log" ref={log} role="log" aria-live="polite">
        {messages.map((m) => (m.sender === 'system' ? <p key={m.seq} className="chatw-sys" lang="mul">{m.body}</p>
          : m.file ? <p key={m.seq} className={`chatw-msg ${m.sender === 'agent' ? 'agent' : 'visitor'}`}><button type="button" className="chatw-file" onClick={() => void download(m.file!.id, m.file!.name)}>{t('Attachment:')}{' '}{m.file.name} ({Math.max(1, Math.round(m.file.size / 1024))}{' '}{t('KB)')}</button></p>
          : <p key={m.seq} className={`chatw-msg ${m.sender === 'agent' || m.sender === 'bot' ? 'agent' : 'visitor'}`} lang="mul">{m.body}</p>))}
        {thread?.typing && <p className="chatw-sys">{t('The visitor is typing…')}</p>}
      </div>
      {closed ? <p className="hint" style={{ margin: 0 }}>{t('This chat has ended.')}</p> : (
        <form className="stack" onSubmit={send}>
          {box.canned.length > 0 && (
            <select aria-label={t('Ready-made reply')} value="" onChange={(e) => { const c = box.canned.find((x) => x.id === e.target.value); if (c) setDraft((d) => (d ? `${d} ${c.body}` : c.body)); }}>
              <option value="">{t('Insert a ready-made reply…')}</option>
              {box.canned.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
          )}
          <textarea rows={3} aria-label={t('Your reply')} maxLength={2000} value={draft} onChange={(e) => type(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }} />
          <div className="row">
            <Button disabled={!draft.trim()}>{t('Send')}</Button>
            <input ref={picker} type="file" hidden aria-label={t('Choose a file')} onChange={(e) => void attach(e.target.files?.[0])} />
            <Button type="button" variant="secondary" onClick={() => picker.current?.click()}>{t('Send a file')}</Button>
            <Button type="button" variant="secondary" onClick={() => void end()}>{t('End chat')}</Button>
          </div>
        </form>
      )}
    </Card>
  );
}
