import { useEffect, useRef } from 'react';
import { Alert, Badge, Button, Card, confirmDialog } from '@dialer/ui';
import { useTranscript } from '../softphone/SoftphoneContext';

const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const LABEL = { off: '', starting: 'Connecting…', live: 'Live', paused: 'Paused (muted or on hold)', unavailable: 'Not available', ended: 'Call ended', refused: 'Stopped: the caller said no' } as const;

/** Live text of the call, when the company has transcription. Shown on the Softphone and the Agent Console. Finished sentences are saved to Call History. */
export function TranscriptPanel() {
  const t = useTranscript();
  const box = useRef<HTMLDivElement>(null);
  // stays at the newest words unless the reader has scrolled up
  useEffect(() => { const el = box.current; if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 80) el.scrollTop = el.scrollHeight; }, [t.lines]);
  if (!t.enabled || t.phase === 'off') return null;
  const running = t.phase === 'starting' || t.phase === 'live' || t.phase === 'paused';

  async function no() {
    if (await confirmDialog({ title: 'The caller said no?', message: 'Transcription stops now, and calls to this number are not transcribed again.', confirmLabel: 'Stop transcription', danger: true })) await t.refuse();
  }

  return (
    <Card title="Live transcript">
      {running && <Alert tone="success">Tell the caller that this call is being transcribed.</Alert>}
      <div className="row" style={{ alignItems: 'center', marginBottom: 8 }}>
        <Badge tone={t.phase === 'live' ? 'ok' : t.phase === 'unavailable' ? 'off' : undefined}>{LABEL[t.phase]}</Badge>
        {running && <Button size="small" variant="secondary" onClick={no}>Caller said no</Button>}
        <span className="hint">Saved to Call History, with card and account numbers hidden.</span>
      </div>
      {t.problem && <p className="hint" role="status">{t.problem}</p>}
      {t.alerts.length > 0 && <Alert>Alert phrase used in this call: {t.alerts.join(', ')}</Alert>}
      {t.quiet.includes('customer') && <Alert>No sound has arrived from the other side for a while. If you cannot hear them either, the call audio is the problem, not the transcript.</Alert>}
      {t.quiet.includes('agent') && <Alert>No sound from your microphone for a while. Check it under "Microphone and speaker".</Alert>}
      <div ref={box} aria-live="polite" style={{ maxHeight: 260, overflowY: 'auto' }}>
        {t.lines.length === 0 ? (running && <p className="hint">Words appear here as they are spoken.</p>) : t.lines.map((l) => (
          <p key={l.key} style={{ margin: '0 0 6px', opacity: l.final ? 1 : 0.6 }}>
            <span className="hint">{clock(l.startMs)} </span><strong>{l.speaker === 'agent' ? 'You' : 'Customer'}: </strong><span lang="mul">{l.text}</span>
          </p>
        ))}
      </div>
    </Card>
  );
}
