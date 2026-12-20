import { ReactNode, useCallback, useEffect, useState } from 'react';
import { Alert, Badge, DataTable, DonutChart, type Paging } from '@dialer/ui';
import { api, saveBlob } from '../api/client';
import type { CallListItem } from '../api/types';
import { errText } from './kit';
import { selectColumn, type Selection } from './selection';
import { t as tr } from '../i18n';

export const STATUS_LABEL: Record<string, string> = { pending: tr('Pending'), calling: tr('Calling…'), ringing: tr('Ringing…'), answered: tr('On call'), success: tr('Success'), not_success: tr('Not success'), completed: tr('Completed'), not_answered: tr('Not answered'), failed: tr('Failed'), invalid: tr('Invalid row') };
const LIVE = ['calling', 'ringing', 'answered'];
export const statusBadge = (s: string) => <Badge tone={s === 'success' || s === 'completed' ? 'ok' : s === 'not_success' || s === 'failed' || s === 'invalid' || s === 'not_answered' ? 'off' : undefined}>{STATUS_LABEL[s] ?? s}</Badge>;

/** Live view of a list's rows: refreshes every 2 s while a call is in progress, every 8 s otherwise, and immediately when `kick` changes. */
export function useListItems(listId: string | null, kick = 0, limit = 500, offset = 0) {
  const [data, setData] = useState<{ items: CallListItem[]; counts: Record<string, number> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!listId) return;
    try { setData(await api.get(`/call-lists/${listId}/items?limit=${limit}&offset=${offset}`)); setError(null); } catch (e) { setError(errText(e, 'Failed to load the list')); }
  }, [listId, limit, offset]);
  const live = LIVE.some((s) => (data?.counts[s] ?? 0) > 0);
  useEffect(() => { setData(null); }, [listId]);
  useEffect(() => { void load(); }, [kick, load]);
  useEffect(() => { const t = setInterval(() => void load(), live ? 2000 : 8000); return () => clearInterval(t); }, [load, live]);
  return { data, error, reload: load };
}

export async function exportList(listId: string, onError: (m: string) => void) {
  try { const { blob, filename } = await api.download('GET', `/call-lists/${listId}/export`); saveBlob(blob, filename); } catch (e) { onError(errText(e, 'Export failed')); }
}

/** Rows that are being called right now cannot be selected for deletion. */
export const isLive = (i: CallListItem) => LIVE.includes(i.status);

export function CallListRows({ items, error, action, selection, paging }: { items: CallListItem[] | null; error: string | null; action?: (i: CallListItem) => ReactNode; selection?: Selection; paging?: Paging }) {
  return (
    <>
      {error && <Alert>{error}</Alert>}
      <DataTable paging={paging} rows={items} rowKey={(i) => i.id} empty={tr('No rows.')}
        columns={[
          ...(selection ? [selectColumn(items, (i: CallListItem) => i.id, selection, (i) => !isLive(i))] : []),
          { key: 'r', header: '#', render: (i) => i.row },
          { key: 'ip', header: tr('Call Server IP'), render: (i) => i.serverHost ?? '' },
          { key: 'sid', header: tr('SIP ID'), render: (i) => i.sipId ?? '' },
          { key: 'pf', header: tr('Prefix'), render: (i) => i.prefix ?? '' },
          { key: 'ph', header: tr('Phone Number'), render: (i) => <>{i.phone}{i.dialed && <div className="hint">{tr('dialled {dialed}', { dialed: i.dialed })}</div>}</> },
          { key: 'pn', header: tr('Process Name'), render: (i) => i.processName ?? '' },
          { key: 'sv', header: tr('Service Provider'), render: (i) => i.serviceProvider ?? '' },
          { key: 'st', header: tr('Status'), render: (i) => <>{statusBadge(i.status)}{i.sipCode ? <span className="hint"> ({i.sipCode})</span> : null}</> },
          { key: 'nt', header: tr('Note'), render: (i) => <span className="hint">{i.result ?? ''}{i.attempts > 1 ? ' · ' + tr('attempt {attempts}', { attempts: i.attempts }) : ''}</span> },
          ...(action ? [{ key: 'a', header: '', render: action }] : []),
        ]} />
    </>
  );
}

/** Success / Not success / still to do, as a donut plus the plain text counts. */
export function ResultDonut({ counts }: { counts: Record<string, number> }) {
  const todo = (counts.pending ?? 0) + (counts.calling ?? 0) + (counts.ringing ?? 0) + (counts.answered ?? 0);
  return <DonutChart size={104} centerLabel="rows" segments={[{ label: tr('Success'), value: counts.success ?? 0, color: 'var(--success)' }, { label: tr('Not success'), value: counts.not_success ?? 0, color: 'var(--danger)' }, { label: tr('To do'), value: todo, color: 'var(--brand-primary)' }]} />;
}

export function Counts({ counts }: { counts: Record<string, number> }) {
  const order = ['pending', 'calling', 'ringing', 'answered', 'success', 'not_success', 'completed', 'not_answered', 'failed', 'invalid'];
  return <span className="hint">{order.filter((k) => counts[k]).map((k) => `${STATUS_LABEL[k].replace('…', '')}: ${counts[k]}`).join(' · ') || '—'}</span>;
}
