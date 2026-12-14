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
      <section className="recap-part"><h4>Customer summary</h4><p lang="mul">{summary.customer}</p></section>
      <section className="recap-part"><h4>Agent summary</h4><p lang="mul">{summary.agent}</p></section>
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
