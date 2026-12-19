import { useEffect, useState } from 'react';
import type { CustomerView } from '@dialer/shared-types';
import { api } from '../api/client';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const KIND = { call: 'Call', chat: 'Chat', callback: 'Callback' } as const;
const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

/** One customer across calls, chats and callbacks: the figures first, then what happened most recently. */
export function CustomerOverview({ leadId, refresh }: { leadId: string; refresh?: number }) {
  const [v, setV] = useState<CustomerView | null>(null);
  useEffect(() => { api.get<CustomerView>(`/leads/${leadId}/overview`).then(setV).catch(() => setV(null)); }, [leadId, refresh]);
  if (!v) return null;
  const none = v.calls.total + v.chats.total + v.callbacks.pending === 0 && v.recent.length === 0;
  return (
    <div className="stack" style={{ margin: '8px 0' }}>
      <h3 style={{ margin: '8px 0 4px', fontSize: 14 }}>With this customer</h3>
      {none ? <p className="hint">No calls, chats or callbacks yet.</p> : (
        <>
          <dl className="call-details">
            <div><dt>Calls</dt><dd>{v.calls.total} ({v.calls.answered} answered, {clock(v.calls.talkSeconds)} talk)</dd></div>
            <div><dt>Missed incoming</dt><dd>{v.calls.missedIncoming}</dd></div>
            <div><dt>Chats</dt><dd>{v.chats.total}{v.chats.averageRating != null ? `, rated ${v.chats.averageRating} of 5` : ''}</dd></div>
            <div><dt>Callbacks planned</dt><dd>{v.callbacks.pending}</dd></div>
            <div><dt>First contact</dt><dd>{v.firstContact ? when(v.firstContact) : '—'}</dd></div>
            <div><dt>Last contact</dt><dd>{v.lastContact ? when(v.lastContact) : '—'}</dd></div>
          </dl>
          <ul className="mon-list">
            {v.recent.map((i) => <li key={`${i.kind}-${i.id}`}><strong>{KIND[i.kind]}</strong> · {when(i.at)} · {i.summary}</li>)}
          </ul>
          <p className="hint">Counts are for the last {v.days} days.</p>
        </>
      )}
    </div>
  );
}
