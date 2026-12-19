import { useEffect, useRef } from 'react';
import { Suggestion, suggestionKey } from './suggest';
import { t as tr } from '../i18n';

const title = (s: Suggestion, topic: string) => (s.next ? `Say next, when you have checked: ${topic}` : topic);
const list = (replies: string[]) => <ul>{replies.map((r, i) => <li key={i} lang="mul">{r}</li>)}</ul>;

/**
 * Answers to read out or put in your own words. Nothing is sent or spoken to the customer by the system. Oldest first: the ones
 * offered just before stay closed until the agent opens one, and the current one is last, open.
 */
export function SuggestedReplies({ suggestion, earlier = [], name }: { suggestion: Suggestion; earlier?: Suggestion[]; name: string }) {
  const box = useRef<HTMLElement>(null);
  const current = useRef<HTMLDivElement>(null);
  const key = suggestionKey(suggestion);
  // a new suggestion is brought into view; opening an earlier one does not move the box
  useEffect(() => { if (box.current && current.current) box.current.scrollTop = current.current.offsetTop - 8; }, [key]);
  return (
    <section ref={box} className="replies" aria-label={tr('Suggested replies')}>
      {earlier.map((s) => (
        <details key={suggestionKey(s)}>
          <summary>{title(s, s.topics.map((t) => t.topic).join(', '))}</summary>
          {s.topics.map((t) => <div key={t.id}>{list(t.replies)}</div>)}
        </details>
      ))}
      <div ref={current} className="replies-current" aria-live="polite">
        {suggestion.said && <p className="replies-said">{name}{' '}{tr('said:')}{' '}<q lang="mul">{suggestion.said}</q></p>}
        {suggestion.topics.map((t) => (
          <div key={t.id}>
            <h4>{title(suggestion, t.topic)}</h4>
            {list(t.replies)}
          </div>
        ))}
      </div>
    </section>
  );
}
