import type { SuggestedReplyView } from '@dialer/shared-types';
import { clock } from './TalkLines';
import { exchanges, Said } from './suggest';
import { callSummary } from './summary';

/** A short summary for each side, with the questions and answers in the order of the call behind it. */
export function CallRecap({ lines, topics, names }: { lines: Said[]; topics: SuggestedReplyView[]; names: { agent: string; customer: string } }) {
  const list = exchanges(lines, topics);
  const summary = callSummary(lines, topics);
  return (
    <>
      {(['Customer', 'Agent'] as const).map((side) => (
        <section className="recap-part" key={side}>
          <h4>{side} summary</h4>
          <p>{side === 'Customer' ? summary.customer : summary.agent}</p>
          {summary.points.length > 0 && <ol>{summary.points.map((p, i) => <li key={i} lang="mul">{side === 'Customer' ? p.asked : p.answered}</li>)}</ol>}
        </section>
      ))}
      {list.length > 0 && (
      <details className="recap-full">
      <summary>Questions and answers, word for word</summary>
      <ol className="recap">
        {list.map((x, i) => (
          <li key={i}>
            <p><span className="hint">{clock(x.startMs)} · {names.customer} asked</span><span lang="mul">{x.asked}</span></p>
            <p className="recap-reply"><span className="hint">{names.agent} replied</span>{x.replied ? <span lang="mul">{x.replied}</span> : <span className="hint">No reply was heard.</span>}</p>
          </li>
        ))}
      </ol>
      </details>
      )}
    </>
  );
}
