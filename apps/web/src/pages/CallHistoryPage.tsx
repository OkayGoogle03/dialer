import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { useLocation, useNavigate } from 'react-router-dom';
import { Alert, Badge, Button, Card, DataTable, PageHeader, TextField } from '@dialer/ui';
import { api } from '../api/client';
import { errText } from '../components/kit';
import { PhraseBadge } from '../transcription/TalkLines';
import { HistoryCall, RESULT, span, when } from './callHistory';

type Tab = 'all' | 'received' | 'dialled';
interface History { everyone: boolean; counts: Record<Tab, number>; total: number; items: HistoryCall[] }

const PAGE = 25;
const TABS: { key: Tab; label: string }[] = [{ key: 'all', label: t('All calls') }, { key: 'received', label: t('Received calls') }, { key: 'dialled', label: t('Dialled calls') }];
/** The chosen day in the viewer's own time zone. */
const dayBound = (d: string, end: boolean) => new Date(`${d}T${end ? '23:59:59.999' : '00:00:00'}`).toISOString();

/** The filters, kept with this entry of the browser's history so they are still there after coming back from a call's page. */
interface Kept { tab: Tab; search: string; from: string; to: string; page: number }

export function CallHistoryPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const kept = (location.state as { kept?: Kept } | null)?.kept;
  const [tab, setTab] = useState<Tab>(kept?.tab ?? 'all');
  const [search, setSearch] = useState(kept?.search ?? '');
  const [term, setTerm] = useState(kept?.search.trim() ?? ''); // the search box, applied after a short pause in typing
  const [from, setFrom] = useState(kept?.from ?? '');
  const [to, setTo] = useState(kept?.to ?? '');
  const [page, setPage] = useState(kept?.page ?? 0);
  const [data, setData] = useState<History | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  useEffect(() => {
    if (search.trim() === term) return;
    const t = setTimeout(() => { setTerm(search.trim()); setPage(0); }, 400);
    return () => clearTimeout(t);
  }, [search, term]);

  function openCall(id: string) {
    navigate(location.pathname, { replace: true, state: { kept: { tab, search, from, to, page } satisfies Kept } });
    navigate(`/call-history/${id}`, { state: { fromList: true } });
  }

  const load = useCallback(async () => {
    const q = new URLSearchParams({ tab, limit: String(PAGE), offset: String(page * PAGE), ...(term ? { search: term } : {}), ...(from ? { from: dayBound(from, false) } : {}), ...(to ? { to: dayBound(to, true) } : {}) });
    const mine = ++latest.current;
    try {
      const r = await api.get<History>(`/call-history?${q}`);
      if (mine === latest.current) { setData(r); setError(null); } // an older, slower answer never replaces a newer one
    } catch (e) { if (mine === latest.current) setError(errText(e, 'Could not load the call history')); }
  }, [tab, term, from, to, page]);
  useEffect(() => { void load(); const t = setInterval(() => void load(), 15_000); return () => clearInterval(t); }, [load]);

  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE));
  return (
    <>
      <PageHeader title={t('Call History')} actions={<Button variant="secondary" onClick={() => void load()}>{t('Refresh')}</Button>} />
      {error && <Alert>{error}</Alert>}
      <Card title={data?.everyone ? t('Calls of all agents') : t('My calls')} className="stack">
        <div className="seg" role="group" aria-label={t('Which calls')}>
          {TABS.map((t) => <button key={t.key} type="button" aria-pressed={tab === t.key} onClick={() => { setTab(t.key); setPage(0); }}>{t.label}{data ? ` (${data.counts[t.key]})` : ''}</button>)}
        </div>
        <div className="inline-form">
          <TextField label={t('Search number, name or process')} value={search} onChange={(e) => setSearch(e.target.value)} autoComplete="off" />
          <TextField label={t('From date')} type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(0); }} />
          <TextField label={t('To date')} type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(0); }} />
          {(search || from || to) && <div className="row inline-actions"><Button size="small" variant="secondary" onClick={() => { setSearch(''); setFrom(''); setTo(''); setPage(0); }}>{t('Clear filters')}</Button></div>}
        </div>
        <DataTable rows={data?.items ?? null} rowKey={(c) => c.id} empty={term || from || to ? t('No calls match these filters.') : tab === 'received' ? t('No received calls yet.') : tab === 'dialled' ? t('No dialled calls yet.') : t('No calls yet.')}
          columns={[
            { key: 't', header: t('Date and time'), render: (c) => when(c.startedAt) },
            { key: 'd', header: t('Type'), render: (c) => <Badge>{c.direction === 'received' ? t('Received') : t('Dialled')}</Badge> },
            { key: 'n', header: t('From / To'), render: (c) => <><strong>{c.otherName ?? c.otherNumber ?? t('Unknown')}</strong><div className="hint">{c.direction === 'received' ? t('From') : t('To')} {c.otherNumber ?? '—'}{c.processName ? ` · ${c.processName}` : ''}</div></> },
            { key: 'm', header: data?.everyone ? t('Agent / line') : t('My line'), render: (c) => <>{data?.everyone ? c.agentName ?? '—' : c.myExtension ?? '—'}<div className="hint">{data?.everyone ? `${c.myExtension ?? '—'} · ` : ''}{c.callServerName ?? '—'}</div></> },
            { key: 'r', header: t('Result'), render: (c) => <><Badge tone={RESULT[c.result].tone}>{RESULT[c.result].label}</Badge>{c.note && <div className="hint">{c.note}</div>}</> },
            { key: 'k', header: t('Talk time'), render: (c) => span(c.talkSeconds) },
            { key: 'p', header: t('Alerts'), render: (c) => (c.alerts.length ? <div className="row">{c.alerts.map((p) => <PhraseBadge key={p.phrase} flag={p} />)}</div> : '—') },
            { key: 'a', header: '', render: (c) => <Button size="small" variant="secondary" onClick={() => openCall(c.id)}>{t('Details')}</Button> },
          ]} />
        <div className="row">
          <Button size="small" variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>{t('Previous')}</Button>
          <span className="hint">{t('Page')}{' '}{page + 1}{' '}{t('of')}{' '}{pages} · {data?.total ?? 0}{' '}{t('calls')}</span>
          <Button size="small" variant="secondary" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>{t('Next')}</Button>
        </div>
      </Card>
    </>
  );
}
