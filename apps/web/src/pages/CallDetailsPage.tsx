import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import type { SuggestedReplyView, TranscriptView } from '@dialer/shared-types';
import { Alert, Badge, Button, Card, PageHeader } from '@dialer/ui';
import { api, ApiError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { errText } from '../components/kit';
import { PhraseBadge, TalkLines } from '../transcription/TalkLines';
import { CallQuality } from '../transcription/CallQuality';
import { CallRecap } from '../transcription/CallRecap';
import { CallEntities } from '../transcription/CallEntities';
import { CallRating } from './CallRating';
import { TalkSides } from '../transcription/TalkSummary';
import { HistoryCall, RESULT, span, when } from './callHistory';

/** One call from Call History: what happened, how the talking went for each side, and the saved text. */
export function CallDetailsPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const fromList = !!(useLocation().state as { fromList?: boolean } | null)?.fromList;
  const { can } = useAuth();
  const [call, setCall] = useState<HistoryCall | null>(null);
  const [view, setView] = useState<TranscriptView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [textProblem, setTextProblem] = useState<string | null>(null);
  // only used to name what the call was about; the summary is shown without them too
  const [topics, setTopics] = useState<SuggestedReplyView[]>([]);
  useEffect(() => { api.get<SuggestedReplyView[]>('/transcription/replies').then(setTopics).catch(() => undefined); }, []);

  useEffect(() => {
    setCall(null); setView(null); setProblem(null); setTextProblem(null);
    api.get<HistoryCall>(`/call-history/${id}`).then(setCall).catch((e) => setProblem(errText(e, 'Could not load this call')));
    api.get<TranscriptView>(`/transcription/calls/${id}/lines`)
      .then(setView)
      .catch((e) => setTextProblem(e instanceof ApiError && e.status === 404 ? 'You can read the transcripts of your own calls only.' : errText(e, 'Could not load the transcript')));
  }, [id]);

  const rows: [string, string][] = !call ? [] : [
    ['Type', call.direction === 'received' ? 'Received call' : 'Dialled call'],
    ['What happened', call.note ?? '—'],
    [call.direction === 'received' ? 'Caller number' : 'Number dialled', call.otherNumber ?? '—'],
    [call.direction === 'received' ? 'Caller name' : 'Name', call.otherName ?? '—'],
    ...(call.direction === 'dialled' ? [['Number typed', call.entered ?? '—'], ['Prefix added', call.prefix ?? 'None'], ['Process', call.processName ?? '—'], ['From a call list', call.fromCallList ? 'Yes' : 'No']] as [string, string][] : []),
    ['My extension (SIP ID)', call.myExtension ?? '—'],
    ['Call server', call.callServerName ?? '—'],
    ['Agent', call.agentName ? `${call.agentName}${call.agentEmail ? ` (${call.agentEmail})` : ''}` : '—'],
    ['Started', when(call.startedAt)],
    ['Answered', when(call.answeredAt)],
    ['Ended', when(call.endedAt)],
    ['Ringing time', span(call.ringSeconds)],
    ['Talk time', span(call.talkSeconds)],
    ['Total time', span(call.totalSeconds)],
    ['End reason', call.hangupCause ?? '—'],
  ];
  const names = { agent: call?.agentName ?? 'Agent', customer: call?.otherName ?? 'Customer' };

  return (
    <>
      <PageHeader title={t('Call details')} actions={<Button variant="secondary" onClick={() => (fromList ? navigate(-1) : navigate('/call-history'))}>{t('Back to Call History')}</Button>} />
      {problem && <Alert>{problem}</Alert>}
      {call && (
        <Card title={`${call.direction === 'received' ? 'From' : 'To'} ${call.otherName ?? call.otherNumber ?? 'Unknown'}`} className="stack">
          <div className="row"><Badge tone={RESULT[call.result].tone}>{RESULT[call.result].label}</Badge>{call.alerts.map((p) => <PhraseBadge key={p.phrase} flag={p} />)}</div>
          <dl className="call-details">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        </Card>
      )}
      {view && view.lines.length > 0 && <Card title={t('Summary')} className="stack"><CallRecap lines={view.lines} topics={topics} names={names} /></Card>}
      {call?.endedAt && <Card title={t('Customer rating')}><CallRating callId={id} /></Card>}
      {view && view.lines.length > 0 && <Card title={t('Found in the call')} className="stack"><CallEntities lines={view.lines} names={names} /></Card>}
      {view && view.lines.length > 0 && <Card title={t('Quality')} className="stack"><CallQuality callId={id} canScore={can('transcripts:read_all')} /></Card>}
      {view?.measures && <Card title={t('Talk measures')} className="stack"><TalkSides view={view} names={names} /></Card>}
      <Card title={t('Transcript')}>
        {textProblem ? <p className="hint">{textProblem}</p> : !view ? <p className="hint">{t('Loading…')}</p>
          : <TalkLines lines={view.lines} names={names} mine="agent" flags={view.alerts} empty={t('No transcript was saved for this call.')} />}
      </Card>
    </>
  );
}
