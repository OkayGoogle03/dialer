import { Alert, Badge, Button, Card, confirmDialog } from '@dialer/ui';
import { useTranscript } from '../softphone/SoftphoneContext';
import { SuggestedReplies } from './SuggestedReplies';
import { PhraseBadge, TalkLines } from './TalkLines';

const LABEL = { off: '', starting: 'Connecting…', live: 'Live', paused: 'Paused (muted or on hold)', unavailable: 'Not available', ended: 'Call ended', refused: 'Stopped: the caller said no' } as const;

/** Live text of the call, when the company has transcription. Shown on the Softphone and the Agent Console. Both people see the same text. */
export function TranscriptPanel() {
  const t = useTranscript();
  if (t.unchecked && !t.enabled) return <Card title="Live transcript"><p className="hint" role="status">Could not check whether transcription is on. Trying again…</p></Card>;
  if (!t.enabled || t.phase === 'off') return null;
  const running = t.phase === 'starting' || t.phase === 'live' || t.phase === 'paused';

  async function no() {
    if (await confirmDialog({ title: 'The caller said no?', message: 'Transcription stops now, and calls to this number are not transcribed again.', confirmLabel: 'Stop transcription', danger: true })) await t.refuse();
  }

  return (
    <Card title="Live transcript" className="talk-card">
      <div className="row talk-head">
        <Badge tone={t.phase === 'live' ? 'ok' : t.phase === 'unavailable' ? 'off' : undefined}>{LABEL[t.phase]}</Badge>
        {running && <Button size="small" variant="secondary" onClick={no}>Caller said no</Button>}
      </div>
      <p className="hint" style={{ margin: '0 0 8px' }}>{running ? 'Tell the caller that this call is being transcribed. ' : ''}Saved to Call History, with card and account numbers hidden.</p>
      {t.problem && <p className="hint" role="status">{t.problem}</p>}
      {t.alerts.length > 0 && <div className="row talk-flags" role="status"><span className="hint">Said in this call:</span>{t.alerts.map((a) => <PhraseBadge key={a.phrase} flag={a} />)}</div>}
      {t.quiet.includes('customer') && <Alert>No sound has arrived from the other side for a while. If you cannot hear them either, the call audio is the problem, not the transcript.</Alert>}
      {t.quiet.includes('agent') && <Alert>No sound from your microphone for a while. Check it under "Microphone and speaker".</Alert>}
      {t.suggestion && <SuggestedReplies suggestion={t.suggestion} earlier={t.earlier} name={t.other ?? 'Customer'} />}
      <TalkLines lines={t.lines} names={{ agent: 'You', customer: t.other ?? 'Customer' }} mine="agent" flags={t.alerts}
        empty={running ? 'Words appear here as they are spoken.' : 'No words were heard.'} />
    </Card>
  );
}
