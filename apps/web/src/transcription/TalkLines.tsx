import { Fragment, useEffect, useRef } from 'react';
import type { ShownLine, Speaker } from './core';

export const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

/** The alert phrases in a sentence, marked: whole words only, the same rule the server flags by. */
function marked(text: string, phrases: string[]) {
  if (!phrases.length) return text;
  const any = phrases.map((p) => p.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s,.\\-]+')).join('|');
  const parts = text.normalize('NFC').split(new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(${any})(?![\\p{L}\\p{M}\\p{N}])`, 'iu'));
  return parts.map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : <Fragment key={i}>{p}</Fragment>));
}

/** A call's words as a conversation: this person on the right, the other on the left. Stays at the newest unless scrolled up. */
export function TalkLines({ lines, names, mine, phrases = [], empty }: {
  lines: (Omit<ShownLine, 'key'> & { key?: string })[]; names: Record<Speaker, string>; mine: Speaker; phrases?: string[]; empty: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const last = lines[lines.length - 1]?.text;
  useEffect(() => { const el = box.current; if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 120) el.scrollTop = el.scrollHeight; }, [lines.length, last]);
  return (
    <div ref={box} className="talk" aria-live="polite">
      {lines.length === 0 ? <p className="hint" style={{ margin: 0 }}>{empty}</p> : lines.map((l, i) => (
        <div key={l.key ?? i} className={`talk-line${l.speaker === mine ? ' mine' : ''}${l.pending ? ' pending' : ''}`}>
          <span className="talk-who">{names[l.speaker]} · {clock(l.startMs)}</span>
          <span lang="mul">{marked(l.text, phrases)}</span>
        </div>
      ))}
    </div>
  );
}
