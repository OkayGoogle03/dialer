import { useEffect, useRef, useState } from 'react';
import type { LiveCallView, TranscriptView } from '@dialer/shared-types';
import { Alert, Badge, Button, Card, DataTable, PageHeader } from '@dialer/ui';
import { api } from '../api/client';
import { errText, Notice } from '../components/kit';
import { talkText } from '../transcription/TalkSummary';

const EVERY_MS = 2000;
const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

/** Asks again two seconds after each answer, so a slow network never piles requests up. */
function usePolled<T>(path: string | null, fallback: string) {
  const [state, setState] = useState<{ path: string; data?: T; problem?: string } | null>(null);
  useEffect(() => {
    if (!path) return;
    let over = false;
    let timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      try {
        const data = await api.get<T>(path);
        if (!over) setState({ path, data });
      } catch (e) { if (!over) setState((s) => ({ path, data: s?.path === path ? s.data : undefined, problem: errText(e, fallback) })); }
      if (!over) timer = setTimeout(ask, EVERY_MS);
    };
    void ask();
    return () => { over = true; clearTimeout(timer); };
  }, [path, fallback]);
  // what was asked for one call is never shown under another
  return state?.path === path ? state : null;
}

/** The answered calls going on now, with their text, talk measures and phrase alerts. For people allowed to read every agent's calls. */
export function LiveCallsPage() {
  const [open, setOpen] = useState<string | null>(null);
  const list = usePolled<{ enabled: boolean; calls: LiveCallView[] }>('/transcription/live', 'Could not load the calls');
  const calls = list?.data?.calls ?? null;
  const call = calls?.find((c) => c.callId === open);
  return (
    <>
      <PageHeader title="Live Calls" />
      {list?.problem && <Alert>{list.problem}</Alert>}
      {list?.data && !list.data.enabled && <Alert>Live transcription is not switched on for your company.</Alert>}
      <Notice>You see the text a few seconds after it is said, once a sentence is finished. You cannot hear the call or speak on it from here.</Notice>
      <Card title="Calls in progress" className="stack">
        <DataTable rows={calls} rowKey={(c) => c.callId} empty="No answered calls right now."
          columns={[
            { key: 'a', header: 'Agent', render: (c) => <strong>{c.agentName ?? '—'}</strong> },
            { key: 'n', header: 'From / To', render: (c) => <>{c.direction === 'received' ? 'From' : 'To'} {c.number ?? '—'}</> },
            { key: 's', header: 'Answered', render: (c) => new Date(c.answeredAt).toLocaleTimeString() },
            { key: 'p', header: 'Phrase alerts', render: (c) => (c.phrases.length ? <div className="row">{c.phrases.map((p) => <Badge key={p} tone="off">{p}</Badge>)}</div> : '—') },
            { key: 'v', header: '', render: (c) => <Button size="small" variant="secondary" aria-expanded={open === c.callId} onClick={() => setOpen(open === c.callId ? null : c.callId)}>{open === c.callId ? 'Hide' : 'Follow'}</Button> },
          ]} />
      </Card>
      {open && <Follow key={open} callId={open} title={call ? `${call.agentName ?? 'Agent'} · ${call.number ?? 'unknown number'}` : 'Call ended'} />}
    </>
  );
}

function Follow({ callId, title }: { callId: string; title: string }) {
  const got = usePolled<TranscriptView>(`/transcription/live/${callId}`, 'Could not load the text');
  const view = got?.data;
  const box = useRef<HTMLDivElement>(null);
  // stays at the newest words unless the reader has scrolled up
  useEffect(() => { const el = box.current; if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 80) el.scrollTop = el.scrollHeight; }, [view?.lines.length]);
  return (
    <Card title={title}>
      {got?.problem && <p className="hint" role="status">{got.problem}</p>}
      {view?.measures && <p className="hint">{talkText(view.measures)}</p>}
      <div ref={box} aria-live="polite" style={{ maxHeight: 320, overflowY: 'auto' }}>
        {!view ? <p className="hint">Loading…</p> : view.lines.length === 0 ? <p className="hint">No text for this call yet.</p> : view.lines.map((l, i) => (
          <p key={i} style={{ margin: '0 0 6px' }}><span className="hint">{clock(l.startMs)} </span><strong>{l.speaker === 'agent' ? 'Agent' : 'Customer'}: </strong><span lang="mul">{l.text}</span></p>
        ))}
      </div>
    </Card>
  );
}
