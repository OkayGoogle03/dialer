import { useEffect, useState } from 'react';
import { t } from '../i18n';
import type { LiveCallView, TranscriptView } from '@dialer/shared-types';
import { Alert, Button, Card, DataTable, PageHeader } from '@dialer/ui';
import { api } from '../api/client';
import { errText, Notice } from '../components/kit';
import { PhraseBadge, TalkLines } from '../transcription/TalkLines';
import { talkText } from '../transcription/TalkSummary';

const EVERY_MS = 2000;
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
      <PageHeader title={t('Live Calls')} />
      {list?.problem && <Alert>{list.problem}</Alert>}
      {list?.data && !list.data.enabled && <Alert>{t('Live transcription is not switched on for your company.')}</Alert>}
      <Notice>{t('You see the text a few seconds after it is said, once a sentence is finished. You cannot hear the call or speak on it from here.')}</Notice>
      <Card title={t('Calls in progress')} className="stack">
        <DataTable rows={calls} rowKey={(c) => c.callId} empty={t('No answered calls right now.')}
          columns={[
            { key: 'a', header: t('Agent'), render: (c) => <strong>{c.agentName ?? '—'}</strong> },
            { key: 'n', header: t('From / To'), render: (c) => <>{c.direction === 'received' ? t('From') : t('To')} {c.number ?? '—'}</> },
            { key: 's', header: t('Answered'), render: (c) => new Date(c.answeredAt).toLocaleTimeString() },
            { key: 'p', header: t('Phrase alerts'), render: (c) => (c.phrases.length ? <div className="row">{c.phrases.map((p) => <PhraseBadge key={p.phrase} flag={p} />)}</div> : '—') },
            { key: 'v', header: '', render: (c) => <Button size="small" variant="secondary" aria-expanded={open === c.callId} onClick={() => setOpen(open === c.callId ? null : c.callId)}>{open === c.callId ? t('Hide') : t('Follow')}</Button> },
          ]} />
      </Card>
      {open && <Follow key={open} callId={open} title={call ? `${call.agentName ?? 'Agent'} · ${call.number ?? 'unknown number'}` : t('Call ended')} />}
    </>
  );
}

function Follow({ callId, title }: { callId: string; title: string }) {
  const got = usePolled<TranscriptView>(`/transcription/live/${callId}`, 'Could not load the text');
  const view = got?.data;
  return (
    <Card title={title}>
      {got?.problem && <p className="hint" role="status">{got.problem}</p>}
      {view?.measures && <p className="hint">{talkText(view.measures)}</p>}
      {!view ? <p className="hint">{t('Loading…')}</p> : <TalkLines lines={view.lines} names={{ agent: t('Agent'), customer: t('Customer') }} mine="agent"
        flags={view.alerts} empty={t('No text for this call yet.')} />}
    </Card>
  );
}
