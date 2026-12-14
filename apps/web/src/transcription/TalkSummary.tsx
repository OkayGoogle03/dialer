import type { TalkMeasures, TranscriptView } from '@dialer/shared-types';
import { PhraseBadge } from './TalkLines';

const secs = (ms: number) => `${Math.round(ms / 1000)} s`;

/** Who spoke how much, long silences and talking over each other, in one line. */
export function talkText(m: TalkMeasures): string {
  const talk = m.agentTalkMs + m.customerTalkMs;
  const agent = talk ? Math.round((m.agentTalkMs / talk) * 100) : 0;
  const times = (n: number, ms: number) => (n ? `${n} (${secs(ms)})` : 'none');
  return `Agent ${agent}% · Customer ${talk ? 100 - agent : 0}% · Silences over 3 s: ${times(m.silenceCount, m.silenceMs)} · Talking over each other: ${times(m.overlapCount, m.overlapMs)}`;
}

const words = (text: string) => text.split(/\s+/).filter(Boolean).length;

/** Agent and customer side by side, then what concerns both. Counted from the saved text. */
export function TalkSides({ view, names }: { view: TranscriptView; names: { agent: string; customer: string } }) {
  const m = view.measures;
  if (!m) return null;
  const talk = m.agentTalkMs + m.customerTalkMs;
  const agentShare = talk ? Math.round((m.agentTalkMs / talk) * 100) : 0;
  const times = (n: number, ms: number) => (n ? `${n} (${secs(ms)})` : 'None');
  return (
    <>
      <div className="talk-sides">
        {(['agent', 'customer'] as const).map((s) => {
          const lines = view.lines.filter((l) => l.speaker === s);
          const said = [...new Map(view.alerts.filter((a) => a.speaker === s).map((a) => [a.phrase, a])).values()];
          const share = talk ? (s === 'agent' ? agentShare : 100 - agentShare) : 0;
          return (
            <section key={s} className="talk-side" aria-label={names[s]}>
              <h4>{names[s]}</h4>
              <div className="talk-share" role="img" aria-label={`${share}% of the talking`}><i style={{ width: `${share}%` }} /></div>
              <dl>
                <div><dt>Talk time</dt><dd>{secs(s === 'agent' ? m.agentTalkMs : m.customerTalkMs)} · {share}%</dd></div>
                <div><dt>Sentences</dt><dd>{lines.length}</dd></div>
                <div><dt>Words</dt><dd>{lines.reduce((n, l) => n + words(l.text), 0)}</dd></div>
                <div><dt>Alert phrases</dt><dd>{said.length ? said.map((p) => <PhraseBadge key={p.phrase} flag={p} />) : 'None'}</dd></div>
              </dl>
            </section>
          );
        })}
      </div>
      <p className="hint">Silences over 3 s: {times(m.silenceCount, m.silenceMs)} · Talking over each other: {times(m.overlapCount, m.overlapMs)}</p>
    </>
  );
}
