import { Alert, Badge, Button, Card, confirmDialog } from '@dialer/ui';
import { useTranscript } from '../softphone/SoftphoneContext';
import { SuggestedReplies } from './SuggestedReplies';
import { PhraseBadge, TalkLines } from './TalkLines';
import { t as tr } from '../i18n';

const LABEL = { off: '', starting: tr('Connecting…'), live: tr('Live'), paused: tr('Paused (muted or on hold)'), unavailable: tr('Not available'), ended: tr('Call ended'), refused: tr('Stopped: the caller said no') } as const;

/** Live text of the call, when the company has transcription. Shown on the Softphone and the Agent Console. Both people see the same text. */
export function TranscriptPanel() {
  const t = useTranscript();
  if (t.unchecked && !t.enabled) return <Card title={tr('Live transcript')}><p className="hint" role="status">{tr('Could not check whether transcription is on. Trying again…')}</p></Card>;
  if (!t.enabled || t.phase === 'off') return null;
  const running = t.phase === 'starting' || t.phase === 'live' || t.phase === 'paused';

  async function no() {
    if (await confirmDialog({ title: tr('The caller said no?'), message: tr('Transcription stops now, and calls to this number are not transcribed again.'), confirmLabel: tr('Stop transcription'), danger: true })) await t.refuse();
  }

  return (
    <Card title={tr('Live transcript')} className="talk-card">
      <div className="row talk-head">
        <Badge tone={t.phase === 'live' ? 'ok' : t.phase === 'unavailable' ? 'off' : undefined}>{LABEL[t.phase]}</Badge>
        {running && <Button size="small" variant="secondary" onClick={no}>{tr('Caller said no')}</Button>}
      </div>
      <p className="hint" style={{ margin: '0 0 8px' }}>{running ? tr('Tell the caller that this call is being transcribed. ') : ''}{tr('Saved to Call History, with card and account numbers hidden.')}</p>
      {t.problem && <p className="hint" role="status">{t.problem}</p>}
      {t.alerts.length > 0 && <div className="row talk-flags" role="status"><span className="hint">{tr('Said in this call:')}</span>{t.alerts.map((a) => <PhraseBadge key={a.phrase} flag={a} />)}</div>}
      {t.quiet.includes('customer') && <Alert>{tr('No sound has arrived from the other side for a while. If you cannot hear them either, the call audio is the problem, not the transcript.')}</Alert>}
      {t.quiet.includes('agent') && <Alert>{tr('No sound from your microphone for a while. Check it under "Microphone and speaker".')}</Alert>}
      {t.suggestion && <SuggestedReplies suggestion={t.suggestion} earlier={t.earlier} name={t.other ?? 'Customer'} />}
      <TalkLines lines={t.lines} names={{ agent: 'You', customer: t.other ?? 'Customer' }} mine="agent" flags={t.alerts}
        empty={running ? tr('Words appear here as they are spoken.') : tr('No words were heard.')} />
    </Card>
  );
}
