import type { SuggestedReplyView } from '@dialer/shared-types';
import { clock } from './TalkLines';
import { calledAbout, exchanges, Said } from './suggest';

/** What the customer asked and what was answered, in the order of the call. The words are the saved ones: nothing is rewritten. */
export function CallRecap({ lines, topics, names }: { lines: Said[]; topics: SuggestedReplyView[]; names: { agent: string; customer: string } }) {
  const list = exchanges(lines, topics);
  const about = calledAbout(lines, topics);
  if (!list.length) return <p className="hint" style={{ margin: 0 }}>No question or request from {names.customer} was found in the saved text.</p>;
  return (
    <>
      {about.length > 0 && <p className="recap-about"><span className="hint">Called about:</span> <strong>{about.join(', ')}</strong></p>}
      <ol className="recap">
        {list.map((x, i) => (
          <li key={i}>
            <p><span className="hint">{clock(x.startMs)} · {names.customer} asked</span><span lang="mul">{x.asked}</span></p>
            <p className="recap-reply"><span className="hint">{names.agent} replied</span>{x.replied ? <span lang="mul">{x.replied}</span> : <span className="hint">No reply was heard.</span>}</p>
          </li>
        ))}
      </ol>
    </>
  );
}
