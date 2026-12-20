import { useCallback, useEffect, useState } from 'react';
import { t } from '../i18n';
import { Link } from 'react-router-dom';
import { Alert, Badge, Button, DataTable, PageHeader, SelectField, TextField, PAGE_SIZES } from '@dialer/ui';
import { api, CallbackView } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { errText, Notice } from '../components/kit';

const STATUS = [{ value: 'pending', label: t('Waiting') }, { value: 'done', label: t('Done') }, { value: 'cancelled', label: t('Cancelled') }, { value: 'all', label: t('All') }];
const toLocal = (iso: string) => new Date(new Date(iso).getTime() - new Date(iso).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

export function CallbacksPage() {
  const { can } = useAuth();
  const manage = can('contacts:manage');
  const [status, setStatus] = useState('pending');
  const [scope, setScope] = useState('mine');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(PAGE_SIZES[0]);
  const [data, setData] = useState<{ items: CallbackView[]; total: number; due: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState<{ id: string; when: string } | null>(null);

  const load = useCallback(async () => {
    try { setData(await api.get(`/callbacks?status=${status}&scope=${scope}&page=${page}&pageSize=${size}`)); setError(null); } catch (e) { setError(errText(e, 'Failed to load callbacks')); }
  }, [status, scope, page, size]);
  useEffect(() => { load(); const t = setInterval(load, 60_000); return () => clearInterval(t); }, [load]);

  async function act(id: string, what: 'done' | 'cancel') {
    try { await api.post(`/callbacks/${id}/${what}`); await load(); } catch (e) { setError(errText(e, 'Could not change the callback')); }
  }
  async function saveMove() {
    if (!moving?.when) return;
    try { await api.patch(`/callbacks/${moving.id}`, { scheduledAt: new Date(moving.when).toISOString() }); setMoving(null); await load(); } catch (e) { setError(errText(e, 'Could not move the callback')); }
  }

  return (
    <>
      <PageHeader title={t('Callbacks')} />
      <Notice>{t('Calls a customer asked for later. They are made when an agent picks a call outcome that needs a callback time, or when a website visitor asks to be called. Overdue ones are marked.')}</Notice>
      {data && data.due > 0 && status === 'pending' && <Alert>{data.due}{' '}{t('callback')}{data.due === 1 ? t(' is') : t('s are')}{' '}{t('due now or overdue.')}</Alert>}
      {error && <Alert>{error}</Alert>}
      <form className="inline-form" onSubmit={(e) => e.preventDefault()} style={{ marginBottom: 12 }}>
        <SelectField label={t('Show')} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} options={STATUS} />
        {manage && <SelectField label={t('Whose')} value={scope} onChange={(e) => { setScope(e.target.value); setPage(1); }} options={[{ value: 'mine', label: t('Mine') }, { value: 'all', label: t('Everyone\'s') }]} />}
      </form>
      {moving && (
        <div className="row" style={{ alignItems: 'flex-end', marginBottom: 12 }}>
          <TextField label={t('New time')} type="datetime-local" value={moving.when} onChange={(e) => setMoving({ ...moving, when: e.target.value })} />
          <Button size="small" onClick={saveMove}>{t('Save time')}</Button>
          <Button size="small" variant="secondary" onClick={() => setMoving(null)}>{t('Cancel')}</Button>
        </div>
      )}
      <DataTable
        paging={{ page, pageSize: size, total: data?.total ?? 0, onPage: setPage, onPageSize: setSize }}
        rows={data?.items ?? null}
        rowKey={(c) => c.id}
        empty={status === 'pending' ? t('No callbacks waiting.') : t('Nothing here.')}
        columns={[
          { key: 'w', header: t('Call at'), render: (c) => <>{new Date(c.scheduledAt).toLocaleString()}{c.overdue && <> <Badge tone="off">{t('Overdue')}</Badge></>}</> },
          { key: 'l', header: t('Customer'), render: (c) => <><Link to="/leads"><strong>{c.leadName}</strong></Link><div className="hint">{c.leadPhone}</div></> },
          { key: 'a', header: t('Agent'), render: (c) => c.userName ?? '—' },
          { key: 'n', header: t('Note'), render: (c) => c.note ?? '—' },
          { key: 's', header: t('Status'), render: (c) => <Badge tone={c.status === 'done' ? 'ok' : c.status === 'cancelled' ? 'off' : undefined}>{STATUS.find((s) => s.value === c.status)?.label ?? c.status}</Badge> },
          {
            key: 'x', header: '', render: (c) => c.status === 'pending' && (
              <div className="row">
                <Button size="small" onClick={() => act(c.id, 'done')}>{t('Done')}</Button>
                <Button size="small" variant="secondary" onClick={() => setMoving({ id: c.id, when: toLocal(c.scheduledAt) })}>{t('Move')}</Button>
                <Button size="small" variant="secondary" onClick={() => act(c.id, 'cancel')}>{t('Cancel')}</Button>
              </div>
            ),
          },
        ]}
      />
    </>
  );
}
