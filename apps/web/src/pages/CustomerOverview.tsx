import { useEffect, useState } from 'react';
import { t } from '../i18n';
import type { CustomerView } from '@dialer/shared-types';
import { api } from '../api/client';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const KIND = { call: t('Call'), chat: t('Chat'), callback: t('Callback') } as const;
const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

/** One customer across calls, chats and callbacks: the figures first, then what happened most recently. */
export function CustomerOverview({ leadId, refresh }: { leadId: string; refresh?: number }) {
  const [v, setV] = useState<CustomerView | null>(null);
  useEffect(() => { api.get<CustomerView>(`/leads/${leadId}/overview`).then(setV).catch(() => setV(null)); }, [leadId, refresh]);
  if (!v) return null;
  const none = v.calls.total + v.chats.total + v.callbacks.pending === 0 && v.recent.length === 0;
  return (
    <div className="stack" style={{ margin: '8px 0' }}>
      <h3 style={{ margin: '8px 0 4px', fontSize: 14 }}>{t('With this customer')}</h3>
      {none ? <p className="hint">{t('No calls, chats or callbacks yet.')}</p> : (
        <>
          <dl className="call-details">
            <div><dt>{t('Calls')}</dt><dd>{v.calls.total} ({v.calls.answered}{' '}{t('answered,')}{' '}{clock(v.calls.talkSeconds)}{' '}{t('talk)')}</dd></div>
            <div><dt>{t('Missed incoming')}</dt><dd>{v.calls.missedIncoming}</dd></div>
            <div><dt>{t('Chats')}</dt><dd>{v.chats.total}{v.chats.averageRating != null ? ', ' + t('rated {averageRating} of 5', { averageRating: v.chats.averageRating }) : ''}</dd></div>
            <div><dt>{t('Callbacks planned')}</dt><dd>{v.callbacks.pending}</dd></div>
            <div><dt>{t('First contact')}</dt><dd>{v.firstContact ? when(v.firstContact) : '—'}</dd></div>
            <div><dt>{t('Last contact')}</dt><dd>{v.lastContact ? when(v.lastContact) : '—'}</dd></div>
          </dl>
          <ul className="mon-list">
            {v.recent.map((i) => <li key={`${i.kind}-${i.id}`}><strong>{KIND[i.kind]}</strong> · {when(i.at)} · {i.summary}</li>)}
          </ul>
          <p className="hint">{t('Counts are for the last {days} days.', { days: v.days })}</p>
        </>
      )}
    </div>
  );
}
