import { FormEvent, useCallback, useEffect, useState } from 'react';
import type { AlertPhraseView } from '@dialer/shared-types';
import { Alert, Button, Card, DataTable, PageHeader, TextField, confirmDialog } from '@dialer/ui';
import { api } from '../api/client';
import { errText, Notice } from '../components/kit';

/** The words and phrases that flag a transcribed call when either person says them. */
export function AlertPhrasesPage() {
  const [rows, setRows] = useState<AlertPhraseView[] | null>(null);
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => api.get<AlertPhraseView[]>('/transcription/phrases').then(setRows).catch((e) => setError(errText(e, 'Could not load the phrases'))), []);
  useEffect(() => { void load(); }, [load]);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (phrase.trim().length < 2) return;
    setBusy(true); setError(null);
    try { await api.post('/transcription/phrases', { phrase }); setPhrase(''); await load(); } catch (err) { setError(errText(err, 'Could not add the phrase')); } finally { setBusy(false); }
  }
  async function remove(p: AlertPhraseView) {
    if (!await confirmDialog({ title: `Remove "${p.phrase}"?`, message: 'New calls are no longer flagged for it. Calls already flagged stay as they are.', confirmLabel: 'Remove', danger: true })) return;
    try { await api.delete(`/transcription/phrases/${p.id}`); await load(); } catch (err) { setError(errText(err, 'Could not remove the phrase')); }
  }

  return (
    <>
      <PageHeader title="Alert Phrases" />
      <Notice>A transcribed call is flagged when the agent or the customer says one of these. Capital letters do not matter and only whole words count. A word can be written in English or in Hindi script depending on how it was heard, so add both spellings, for example "refund" and "रिफंड".</Notice>
      {error && <Alert>{error}</Alert>}
      <Card title="Phrases" className="stack">
        <form className="inline-form" onSubmit={add}>
          <TextField label="New word or phrase" value={phrase} onChange={(e) => setPhrase(e.target.value)} maxLength={100} autoComplete="off" />
          <Button disabled={busy || phrase.trim().length < 2}>Add</Button>
        </form>
        <DataTable rows={rows} rowKey={(p) => p.id} empty="No phrases yet, so no call is flagged."
          columns={[
            { key: 'p', header: 'Word or phrase', render: (p) => <strong lang="mul">{p.phrase}</strong> },
            { key: 'd', header: 'Added', render: (p) => new Date(p.createdAt).toLocaleDateString() },
            { key: 'x', header: '', render: (p) => <Button size="small" variant="secondary" onClick={() => void remove(p)}>Remove</Button> },
          ]} />
      </Card>
    </>
  );
}
