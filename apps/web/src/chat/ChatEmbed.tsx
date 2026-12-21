import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatMessageView, ChatThread, PublicChatConfig } from '@dialer/shared-types';
import '@dialer/ui/styles.css';

/*
 * The visitor's chat window. It is a page of its own (/chat-embed?c=<company>) that a company's website shows in a frame, so it talks
 * to the dialer from the dialer's own address and needs no cross-site permission. It has no sign-in: the visitor's chat is
 * found by its id and a secret token kept in this browser.
 */

/** Messages not shown yet. Two requests can overlap and bring the same messages twice. */
const addNew = (shown: ChatMessageView[], got: ChatMessageView[]) => { const seen = new Set(shown.map((m) => m.seq)); return [...shown, ...got.filter((m) => !seen.has(m.seq))]; };

const BASE = '/api/v1/public/chat';
const POLL_MS = 2500;
const TYPING_EVERY_MS = 3000;
const fileSize = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${Math.round(n / 1024)} KB` : `${(n / 1_048_576).toFixed(1)} MB`);
const key = (c: string) => `dialer.chat.${c}`;

interface Saved { id: string; token: string }
const readSaved = (c: string): Saved | null => { try { const v = JSON.parse(localStorage.getItem(key(c)) ?? 'null'); return v?.id && v?.token ? v : null; } catch { return null; } };
const writeSaved = (c: string, v: Saved | null) => { try { if (v) localStorage.setItem(key(c), JSON.stringify(v)); else localStorage.removeItem(key(c)); } catch { /* a browser that keeps nothing: the chat lasts until the page closes */ } };

async function call<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
  const form = body instanceof FormData;
  const res = await fetch(`${BASE}${path}`, {
    method, headers: { Accept: 'application/json', ...(body !== undefined && !form ? { 'Content-Type': 'application/json' } : {}), ...(token ? { 'x-chat-token': token } : {}) },
    body: body === undefined ? undefined : form ? body : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data?.error?.message ?? 'Something went wrong'), { status: res.status });
  return data as T;
}

export function ChatEmbed() {
  const company = (new URLSearchParams(location.search).get('c') ?? '').toLowerCase();
  const query = new URLSearchParams(location.search);
  const page = query.get('p') ?? '';
  /** What the website's chat button passed along: the page title, where the visitor came from, their language, and a few values the website chose. */
  const site = useMemo(() => {
    let context: Record<string, string> | undefined;
    try { const x = JSON.parse(query.get('x') ?? 'null'); if (x && typeof x === 'object' && !Array.isArray(x)) context = x; } catch { /* nothing passed */ }
    return { pageTitle: query.get('t') || undefined, referrer: query.get('r') || undefined, language: query.get('l') || undefined, context };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [config, setConfig] = useState<PublicChatConfig | null | 'unavailable'>(null);
  const [saved, setSaved] = useState<Saved | null>(() => readSaved(company));
  const [messages, setMessages] = useState<ChatMessageView[]>([]);
  const [thread, setThread] = useState<Pick<ChatThread, 'status' | 'agentName' | 'rated' | 'options' | 'typing' | 'queue' | 'endsInSeconds' | 'cobrowse'> | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState('');
  const [form, setForm] = useState({ name: '', contact: '', message: '' });
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const last = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  const [calling, setCalling] = useState(false);
  const [callForm, setCallForm] = useState({ name: '', phone: '', at: '', note: '' });
  const [callAsked, setCallAsked] = useState(false);
  // the channel selector: whether the visitor has chosen chat
  const [picked, setPicked] = useState(false);
  const [help, setHelp] = useState<{ title: string; body: string }[]>([]);
  const lastTyped = useRef(0);
  // whether the website is showing this window; it says so when the chat button is pressed
  const [shown, setShown] = useState(true);
  const seen = useRef(0);

  useEffect(() => { document.title = 'Chat'; call<PublicChatConfig>('GET', `/config?c=${encodeURIComponent(company)}`).then(setConfig).catch(() => setConfig('unavailable')); }, [company]);

  const poll = useCallback(async () => {
    if (!saved || document.hidden) return;
    try {
      const t = await call<ChatThread>('GET', `/${saved.id}/messages?c=${encodeURIComponent(company)}&after=${last.current}`, undefined, saved.token);
      setThread({ status: t.status, agentName: t.agentName, rated: t.rated, options: t.options, typing: t.typing, queue: t.queue, endsInSeconds: t.endsInSeconds, cobrowse: t.cobrowse });
      if (t.messages.length) { last.current = Math.max(last.current, t.messages[t.messages.length - 1].seq); setMessages((m) => addNew(m, t.messages)); }
    } catch (e) {
      if ((e as { status?: number }).status === 404) { writeSaved(company, null); setSaved(null); setMessages([]); last.current = 0; setThread(null); } // an old chat that no longer exists
    }
  }, [saved, company]);
  useEffect(() => {
    if (!saved) return;
    void poll();
    const t = setInterval(poll, POLL_MS);
    return () => clearInterval(t);
  }, [saved, poll]);
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }); }, [messages.length, thread?.typing]);

  useEffect(() => {
    const hear = (e: MessageEvent) => { if (e.source === window.parent && e.data?.type === 'dialer-chat:shown') setShown(!!e.data.shown); };
    window.addEventListener('message', hear);
    return () => window.removeEventListener('message', hear);
  }, []);
  // while the window is closed, the button on the website counts what has arrived (only the number leaves this page)
  useEffect(() => {
    if (shown) seen.current = last.current;
    if (window.parent !== window) window.parent.postMessage({ type: 'dialer-chat:unread', count: shown ? 0 : messages.filter((m) => m.seq > seen.current && m.sender !== 'visitor').length }, '*');
  }, [shown, messages]);

  // co-browsing works only inside a company's website: the page to show is the one around this window
  const framed = window.parent !== window;
  const sharing = !!saved && thread?.cobrowse === 'on';
  useEffect(() => { if (framed && thread) window.parent.postMessage({ type: 'dialer-chat:share', on: sharing }, '*'); }, [framed, sharing, !thread]); // eslint-disable-line react-hooks/exhaustive-deps
  const answer = useCallback((allow: boolean) => {
    if (!saved) return;
    setThread((t) => t && { ...t, cobrowse: allow ? 'on' : undefined });
    call('POST', `/${saved.id}/cobrowse?c=${encodeURIComponent(company)}`, { allow }, saved.token).then(() => poll()).catch((e) => { setError((e as Error).message); void poll(); });
  }, [saved, company, poll]);
  useEffect(() => {
    if (!sharing || !saved) return;
    const hear = (e: MessageEvent) => {
      if (e.source !== window.parent || e.data?.type !== 'dialer-chat:page' || typeof e.data.page !== 'string') return;
      const body = new FormData();
      for (const k of ['url', 'width', 'height', 'x', 'y']) body.append(k, String(e.data[k] ?? ''));
      body.append('page', new Blob([e.data.page], { type: 'text/plain' }), 'page.html');
      call('POST', `/${saved.id}/cobrowse/page?c=${encodeURIComponent(company)}`, body, saved.token).catch((err) => { if ((err as { status?: number }).status === 400) setError((err as Error).message); });
    };
    window.addEventListener('message', hear);
    window.parent.postMessage({ type: 'dialer-chat:share', on: false }, '*');
    window.parent.postMessage({ type: 'dialer-chat:share', on: true }, '*');
    return () => window.removeEventListener('message', hear);
  }, [sharing, saved, company]);

  // suggest help articles while the first message is being written
  useEffect(() => {
    if (saved || form.message.trim().length < 3) return setHelp([]);
    const timer = setTimeout(() => { call<{ title: string; body: string }[]>('GET', `/help?c=${encodeURIComponent(company)}&q=${encodeURIComponent(form.message.slice(0, 200))}`).then(setHelp).catch(() => setHelp([])); }, 600);
    return () => clearTimeout(timer);
  }, [form.message, saved, company]);

  function type(text: string) {
    setDraft(text);
    if (!saved || thread?.status !== 'active' || !text || Date.now() - lastTyped.current < TYPING_EVERY_MS) return;
    lastTyped.current = Date.now();
    call('POST', `/${saved.id}/typing?c=${encodeURIComponent(company)}`, {}, saved.token).catch(() => undefined);
  }

  async function askForCall(e: FormEvent) {
    e.preventDefault();
    if (!callForm.name.trim() || !callForm.phone.trim()) return setError('Please give your name and mobile number.');
    setBusy(true); setError(null);
    try {
      await call('POST', '/callback', { c: company, name: callForm.name, phone: callForm.phone, at: callForm.at ? new Date(callForm.at).toISOString() : undefined, note: callForm.note || undefined });
      setCallAsked(true);
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  async function start(e: FormEvent) {
    e.preventDefault();
    if (!form.name.trim() || !form.message.trim()) return setError('Please give your name and a message.');
    setBusy(true); setError(null);
    try {
      const r = await call<{ sessionId: string; token: string }>('POST', '/start', { c: company, name: form.name, contact: form.contact || undefined, message: form.message, pageUrl: page || undefined, ...site });
      const s = { id: r.sessionId, token: r.token };
      writeSaved(company, s); last.current = 0; setMessages([]); setSaved(s);
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  async function send(e: FormEvent) {
    e.preventDefault();
    if (!saved || !draft.trim()) return;
    const text = draft;
    setDraft(''); setError(null);
    try { await call('POST', `/${saved.id}/messages?c=${encodeURIComponent(company)}`, { body: text }, saved.token); void poll(); } catch (err) { setDraft(text); setError((err as Error).message); }
  }
  async function choose(id: string) {
    if (!saved) return;
    setError(null);
    try { await call('POST', `/${saved.id}/choose?c=${encodeURIComponent(company)}`, { nodeId: id }, saved.token); void poll(); } catch (err) { setError((err as Error).message); void poll(); }
  }
  async function askForAgent() {
    if (!saved) return;
    setError(null);
    try { await call('POST', `/${saved.id}/agent?c=${encodeURIComponent(company)}`, {}, saved.token); void poll(); } catch (err) { setError((err as Error).message); }
  }
  async function attach(file: File | undefined) {
    if (!saved || !file) return;
    setError(null);
    const body = new FormData();
    body.append('file', file);
    try { await call('POST', `/${saved.id}/files?c=${encodeURIComponent(company)}`, body, saved.token); void poll(); } catch (err) { setError((err as Error).message); } finally { if (picker.current) picker.current.value = ''; }
  }
  async function download(fileId: string, name: string) {
    if (!saved) return;
    try {
      const res = await fetch(`${BASE}/${saved.id}/files/${fileId}?c=${encodeURIComponent(company)}`, { headers: { 'x-chat-token': saved.token } });
      if (!res.ok) throw new Error('Could not download the file');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url; a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) { setError((err as Error).message); }
  }
  async function finish() {
    if (!saved) return;
    try { await call('POST', `/${saved.id}/close?c=${encodeURIComponent(company)}`, rating ? { rating, comment: comment || undefined } : {}, saved.token); void poll(); } catch (err) { setError((err as Error).message); }
  }
  async function sendRating() {
    if (!saved || !rating) return;
    try { await call('POST', `/${saved.id}/close?c=${encodeURIComponent(company)}`, { rating, comment: comment || undefined }, saved.token); void poll(); } catch (err) { setError((err as Error).message); }
  }
  function again() { writeSaved(company, null); setSaved(null); setMessages([]); setThread(null); last.current = 0; setRating(0); setComment(''); setForm((f) => ({ ...f, message: '' })); }

  if (config === null) return <div className="chatw"><p className="chatw-note">Loading…</p></div>;
  if (config === 'unavailable' || !config.enabled) return <div className="chatw"><p className="chatw-note">Chat is not available right now.</p></div>;

  const closed = thread?.status === 'closed';
  const sel = config.selector;
  const onlyCall = !saved && sel?.channels.length === 1 && sel.channels[0] === 'call';
  const choosing = !saved && !!sel && !picked && !calling && sel.channels.length > 1;
  const leave = () => { setCalling(false); setCallAsked(false); setError(null); setPicked(false); };
  const waitText = sel?.waitMinutes == null ? 'We are away. Leave a message and we will reply.' : sel.waitMinutes === 0 ? 'An agent is free now.' : `About ${sel.waitMinutes} minute${sel.waitMinutes === 1 ? '' : 's'} wait.`;
  return (
    <div className="chatw">
      <header className="chatw-head"><b>{config.company}</b><span>{thread?.agentName ? `with ${thread.agentName}` : config.online ? 'We are online' : 'We are away'}</span></header>
      {choosing ? (
        <div className="chatw-form chatw-pick">
          <p className="chatw-note">How would you like to reach us?</p>
          {sel!.channels.map((c) => c === 'chat'
            ? <button key={c} type="button" className="chatw-btn" onClick={() => setPicked(true)}>Chat with us<small>{waitText}</small></button>
            : <button key={c} type="button" className="chatw-btn" onClick={() => { setCalling(true); setError(null); }}>Ask us to call you<small>Now or at a time you choose.</small></button>)}
        </div>
      ) : !saved && (calling || onlyCall) ? (
        callAsked ? (
          <div className="chatw-end">
            <p className="chatw-note" role="status">Thank you. We have your request and will call you.</p>
            <button type="button" className="chatw-link" onClick={leave}>{sel ? 'Back' : 'Back to chat'}</button>
          </div>
        ) : (
          <form className="chatw-form" onSubmit={askForCall} noValidate>
            <p className="chatw-note">Leave your number and we will call you.</p>
            {error && <p className="chatw-error" role="alert">{error}</p>}
            <label>Your name<input value={callForm.name} maxLength={100} autoComplete="name" onChange={(e) => setCallForm({ ...callForm, name: e.target.value })} /></label>
            <label>Mobile number<input value={callForm.phone} maxLength={20} type="tel" autoComplete="tel" onChange={(e) => setCallForm({ ...callForm, phone: e.target.value })} /></label>
            <label>When (leave empty for as soon as possible)<input type="datetime-local" value={callForm.at} onChange={(e) => setCallForm({ ...callForm, at: e.target.value })} /></label>
            <label>What is it about? (optional)<input value={callForm.note} maxLength={200} onChange={(e) => setCallForm({ ...callForm, note: e.target.value })} /></label>
            <button className="chatw-btn" disabled={busy}>{busy ? 'Sending…' : 'Call me'}</button>
            <button type="button" className="chatw-link" onClick={leave}>{sel ? 'Back' : 'Back to chat'}</button>
          </form>
        )
      ) : !saved ? (
        <form className="chatw-form" onSubmit={start} noValidate>
          <p className="chatw-note">{config.online ? config.welcome : config.offlineMessage}</p>
          {sel && <button type="button" className="chatw-link" onClick={leave}>Back</button>}
          {error && <p className="chatw-error" role="alert">{error}</p>}
          <label>Your name<input value={form.name} maxLength={100} autoComplete="name" onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label>Email or phone (optional)<input value={form.contact} maxLength={100} autoComplete="email" onChange={(e) => setForm({ ...form, contact: e.target.value })} /></label>
          <label>How can we help?<textarea rows={3} maxLength={2000} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} /></label>
          {help.length > 0 && (
            <div className="chatw-help">
              <p className="chatw-note">These may answer your question:</p>
              {help.map((h) => <details key={h.title}><summary>{h.title}</summary><p lang="mul">{h.body}</p></details>)}
            </div>
          )}
          <button className="chatw-btn" disabled={busy}>{busy ? 'Starting…' : 'Start chat'}</button>
          {config.callback && !sel && <button type="button" className="chatw-link" onClick={() => { setCalling(true); setError(null); setCallForm((f) => ({ ...f, name: f.name || form.name })); }}>Call me instead</button>}
        </form>
      ) : (
        <>
          <div className="chatw-log" ref={box} role="log" aria-live="polite">
            {messages.map((m) => (m.sender === 'system'
              ? <p key={m.seq} className="chatw-sys" lang="mul">{m.body}</p>
              : m.file
                ? <p key={m.seq} className={`chatw-msg ${m.sender}`}><button type="button" className="chatw-file" onClick={() => void download(m.file!.id, m.file!.name)}>Attachment: {m.file.name} ({fileSize(m.file.size)})</button></p>
                : <p key={m.seq} className={`chatw-msg ${m.sender === 'bot' ? 'agent' : m.sender}`} lang="mul">{m.body}</p>))}
            {thread?.typing && <p className="chatw-sys">{thread.agentName ?? 'The agent'} is typing…</p>}
            {thread?.queue && <p className="chatw-sys">You are number {thread.queue.position} in the queue.{thread.queue.minutes ? ` People have waited about ${thread.queue.minutes} min today.` : ''}</p>}
            {thread?.endsInSeconds !== undefined && <p className="chatw-sys" role="status">This chat will end soon if you do not reply.</p>}
            {thread?.status === 'bot' && (
              <div className="chatw-options" role="group" aria-label="Options">
                {thread.options?.map((o) => <button key={o.id} type="button" onClick={() => void choose(o.id)}>{o.label}</button>)}
                <button type="button" className="agent" onClick={() => void askForAgent()}>Talk to an agent</button>
              </div>
            )}
          </div>
          {error && <p className="chatw-error" role="alert">{error}</p>}
          {!closed && framed && thread?.cobrowse === 'asked' && (
            <div className="chatw-share" role="alertdialog" aria-label="Page sharing">
              <p>{thread.agentName ?? 'The agent'} asks to see the page you are on. They can only look, and what you type in boxes is hidden.</p>
              <button type="button" className="chatw-btn" onClick={() => answer(true)}>Allow</button>
              <button type="button" className="chatw-link" onClick={() => answer(false)}>No</button>
            </div>
          )}
          {!closed && sharing && (
            <div className="chatw-share" role="status">
              <p>You are sharing this page.</p>
              <button type="button" className="chatw-link" onClick={() => answer(false)}>Stop sharing</button>
            </div>
          )}
          {closed ? (
            <div className="chatw-end">
              <p className="chatw-note">{thread?.rated ? 'Thank you for your feedback.' : 'This chat has ended. How was it?'}</p>
              {!thread?.rated && (
                <>
                  <div className="chatw-stars" role="radiogroup" aria-label="Rating">
                    {[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} of 5`} className={n <= rating ? 'on' : ''} onClick={() => setRating(n)}>★</button>)}
                  </div>
                  <input placeholder="Anything to add? (optional)" maxLength={300} value={comment} onChange={(e) => setComment(e.target.value)} />
                  <button className="chatw-btn" disabled={!rating} onClick={() => void sendRating()}>Send</button>
                </>
              )}
              <button className="chatw-link" onClick={again}>Start a new chat</button>
            </div>
          ) : (
            <form className="chatw-compose" onSubmit={send}>
              <textarea rows={2} maxLength={2000} placeholder="Type a message" aria-label="Message" value={draft} onChange={(e) => type(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(e as unknown as FormEvent); } }} />
              {draft.length > 1500 && <span className="chatw-note">{draft.length} / 2000</span>}
              <button className="chatw-btn" disabled={!draft.trim()}>Send</button>
              <input ref={picker} type="file" hidden aria-label="Choose a file" onChange={(e) => void attach(e.target.files?.[0])} />
              {thread?.status === 'active' && <button type="button" className="chatw-link" onClick={() => picker.current?.click()}>Send a file</button>}
              <button type="button" className="chatw-link" onClick={() => void finish()}>End chat</button>
            </form>
          )}
        </>
      )}
    </div>
  );
}
