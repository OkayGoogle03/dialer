import { Fragment, useEffect, useRef } from 'react';
import type { FlaggedPhrase } from '@dialer/shared-types';
import { flagSentence, ShownLine, Speaker } from './core';

export const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

/** A phrase in the colour of its group. */
export const PhraseBadge = ({ flag }: { flag: FlaggedPhrase }) => <span className={`badge flagged cat-${flag.category}`}>{flag.phrase}</span>;

/** A call's words as a conversation: this person on the right, the other on the left. Stays at the newest unless scrolled up. */
export function TalkLines({ lines, names, mine, flags = [], empty }: {
  lines: (Omit<ShownLine, 'key'> & { key?: string })[]; names: Record<Speaker, string>; mine: Speaker; flags?: FlaggedPhrase[]; empty: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const last = lines[lines.length - 1]?.text;
  useEffect(() => { const el = box.current; if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 120) el.scrollTop = el.scrollHeight; }, [lines.length, last]);
  return (
    <div ref={box} className="talk" aria-live="polite">
      {lines.length === 0 ? <p className="hint" style={{ margin: 0 }}>{empty}</p> : lines.map((l, i) => {
        const { category, parts } = flagSentence(l.text, flags);
        return (
          // plain unless something flagged was said; then the sentence takes the colour of that group
          <div key={l.key ?? i} className={`talk-line${l.speaker === mine ? ' mine' : ''}${l.pending ? ' pending' : ''}${category ? ` flagged cat-${category}` : ''}`}>
            <span className="talk-who"><b>{names[l.speaker]}</b> · {clock(l.startMs)}</span>
            <span lang="mul">{parts.map((p, n) => (p.category ? <mark key={n} className={`cat-${p.category}`}>{p.text}</mark> : <Fragment key={n}>{p.text}</Fragment>))}</span>
          </div>
        );
      })}
    </div>
  );
}
