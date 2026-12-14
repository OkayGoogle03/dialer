import { Fragment, useEffect, useRef } from 'react';
import type { FlaggedPhrase } from '@dialer/shared-types';
import { flagSentence, ShownLine, Speaker } from './core';
import { TONE_LABEL, tones } from './tone';

export const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

/** A phrase in the colour of its group. */
export const PhraseBadge = ({ flag }: { flag: FlaggedPhrase }) => <span className={`badge flagged cat-${flag.category}`}>{flag.phrase}</span>;

/**
 * A call's words as a conversation: this person on the right, the other on the left. Each sentence is coloured by what it is: the
 * customer's query, or how the agent's answer went. Stays at the newest unless scrolled up.
 */
export function TalkLines({ lines, names, mine, flags = [], empty }: {
  lines: (Omit<ShownLine, 'key'> & { key?: string })[]; names: Record<Speaker, string>; mine: Speaker; flags?: FlaggedPhrase[]; empty: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const last = lines[lines.length - 1]?.text;
  useEffect(() => { const el = box.current; if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 120) el.scrollTop = el.scrollHeight; }, [lines.length, last]);
  const colours = tones(lines);
  return (
    <div ref={box} className="talk" aria-live="polite">
      {lines.length === 0 ? <p className="hint" style={{ margin: 0 }}>{empty}</p> : lines.map((l, i) => {
        const { parts } = flagSentence(l.text, flags);
        const tone = colours[i];
        return (
          // the sentence takes the colour of its tone; a watched phrase in it is marked
          <div key={l.key ?? i} className={`talk-line${l.speaker === mine ? ' mine' : ''}${l.pending ? ' pending' : ''}${tone ? ` tone-${tone}` : ''}`}>
            <span className="talk-who"><b>{names[l.speaker]}</b> · {clock(l.startMs)}{tone && tone !== 'query' && <> · <b className="tone-name">{TONE_LABEL[tone]}</b></>}</span>
            <span lang="mul">{parts.map((p, n) => (p.category ? <mark key={n}>{p.text}</mark> : <Fragment key={n}>{p.text}</Fragment>))}</span>
          </div>
        );
      })}
    </div>
  );
}
