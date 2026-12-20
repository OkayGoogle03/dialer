import { FormEvent, useCallback, useEffect, useState } from 'react';
import { t } from '../i18n';
import { Alert, Badge, Button, Card, DataTable, PageHeader, SelectField, TextField, PAGE_SIZES } from '@dialer/ui';
import { api, ConsentView } from '../api/client';
import { errText, Notice } from '../components/kit';

const TYPES = [{ value: 'calling', label: t('Calls') }, { value: 'sms', label: t('SMS') }, { value: 'email', label: t('Email') }, { value: 'recording', label: t('Transcription') }];
const STATUS = [{ value: 'granted', label: t('Agreed') }, { value: 'withdrawn', label: t('Withdrawn') }];

export function ConsentPage() {
  const [phone, setPhone] = useState('');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(PAGE_SIZES[0]);
  const [data, setData] = useState<{ items: ConsentView[]; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setData(await api.get<{ items: ConsentView[]; total: number }>(`/consents?page=${page}&pageSize=${size}&phone=${encodeURIComponent(phone.trim())}`)); setError(null); } catch (e) { setError(errText(e, 'Failed to load the consent records')); }
  }, [phone, page, size]);
  useEffect(() => { load(); }, [load]);

  return (
    <>
      <PageHeader title={t('Consent')} />
      <Notice>{t('A record of what each customer agreed to. Records are only added, never changed: the newest one for a number and a kind of contact is what counts. If a customer withdraws consent to be called, the number goes on the Do Not Call list at once.')}</Notice>
      <RecordConsent onSaved={load} />
      <form className="inline-form" onSubmit={(e) => e.preventDefault()} style={{ margin: '12px 0' }}>
        <TextField label={t('Show one number')} type="search" value={phone} placeholder={t('Leave empty for the latest')} onChange={(e) => { setPhone(e.target.value); setPage(1); }} />
      </form>
      {error && <Alert>{error}</Alert>}
      <DataTable
        paging={{ page, pageSize: size, total: data?.total ?? 0, onPage: setPage, onPageSize: setSize }}
        rows={data?.items ?? null}
        rowKey={(c) => c.id}
        empty={t('No consent records yet.')}
        columns={[
          { key: 't', header: t('When'), render: (c) => new Date(c.createdAt).toLocaleString() },
          { key: 'p', header: t('Number'), render: (c) => <strong>{c.phone}</strong> },
          { key: 'k', header: t('Contact by'), render: (c) => TYPES.find((t) => t.value === c.type)?.label ?? c.type },
          { key: 's', header: t('Answer'), render: (c) => <Badge tone={c.status === 'granted' ? 'ok' : 'off'}>{c.status === 'granted' ? t('Agreed') : t('Withdrawn')}</Badge> },
          { key: 'o', header: t('How it was given'), render: (c) => c.source },
          { key: 'n', header: t('Note'), render: (c) => c.note ?? '—' },
          { key: 'u', header: t('Recorded by'), render: (c) => c.recordedByName ?? '—' },
        ]}
      />
    </>
  );
}

function RecordConsent({ onSaved }: { onSaved: () => void }) {
  const [f, setF] = useState({ phone: '', type: 'calling', status: 'granted', source: '', note: '' });
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!f.phone.trim()) return setError(t('Enter the phone number'));
    if (!f.source.trim()) return setError(t('Say how the answer was given, for example "phone call" or "web form"'));
    setBusy(true); setError(null); setDone(null);
    try {
      await api.post('/consents', { phone: f.phone, type: f.type, status: f.status, source: f.source.trim(), ...(f.note.trim() ? { note: f.note.trim() } : {}) });
      setDone(f.type === 'calling' && f.status === 'withdrawn' ? 'Saved. The number is now on the Do Not Call list.' : 'Saved.');
      setF({ ...f, phone: '', note: '' });
      onSaved();
    } catch (err) { setError(errText(err, 'Could not save')); } finally { setBusy(false); }
  }
  return (
    <Card title={t('Record an answer')}>
      <form onSubmit={submit} noValidate style={{ maxWidth: 520 }}>
        {error && <Alert>{error}</Alert>}
        {done && <Alert tone="success">{done}</Alert>}
        <TextField label={t('Phone number *')} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} autoComplete="off" />
        <div className="row">
          <SelectField label={t('Contact by')} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} options={TYPES} />
          <SelectField label={t('Answer')} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} options={STATUS} />
        </div>
        <TextField label={t('How it was given *')} value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} autoComplete="off" hint={t('For example: phone call, web form, SMS reply')} />
        <TextField label={t('Note')} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} autoComplete="off" />
        <Button busy={busy}>{t('Save')}</Button>
      </form>
    </Card>
  );
}
