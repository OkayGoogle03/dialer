import { FormEvent, useCallback, useEffect, useState } from 'react';
import type { AlertPhraseView, PhraseCategory } from '@dialer/shared-types';
import { Alert, Button, Card, DataTable, PageHeader, SelectField, TextField, confirmDialog } from '@dialer/ui';
import { api, ApiError } from '../api/client';
import { errText, Notice } from '../components/kit';
import { PhraseBadge } from '../transcription/TalkLines';
import { t } from '../i18n';

const GROUPS: { value: PhraseCategory; label: string }[] = [
  { value: 'risk', label: t('Red: refund, fraud') },
  { value: 'sensitive', label: t('Blue: card, PIN, blocking') },
  { value: 'request', label: t('Green: balance, KYC, Aadhaar') },
];

/** A starting list, in both spellings a word can be heard in. Added only when the administrator asks; each can be removed. */
const COMMON: Record<PhraseCategory, string[]> = {
  risk: ['refund', 'रिफंड', 'fraud', 'फ्रॉड', 'scam', 'धोखा'],
  sensitive: ['debit card', 'डेबिट कार्ड', 'credit card', 'क्रेडिट कार्ड', 'DC', 'CC', 'PIN', 'पिन', 'CVV', 'OTP', 'ओटीपी', 'block', 'blocking', 'blocked', 'ब्लॉक'],
  request: ['account balance', 'अकाउंट बैलेंस', 'balance', 'बैलेंस', 'KYC', 'केवाईसी', 'Aadhaar', 'Aadhar', 'आधार'],
};

/** The words and phrases that flag a transcribed call when either person says them. */
export function AlertPhrasesPage() {
  const [rows, setRows] = useState<AlertPhraseView[] | null>(null);
  const [phrase, setPhrase] = useState('');
  const [category, setCategory] = useState<PhraseCategory>('risk');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => api.get<AlertPhraseView[]>('/transcription/phrases').then(setRows).catch((e) => setError(errText(e, 'Could not load the phrases'))), []);
  useEffect(() => { void load(); }, [load]);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (phrase.trim().length < 2) return;
    setBusy(true); setError(null);
    try { await api.post('/transcription/phrases', { phrase, category }); setPhrase(''); await load(); } catch (err) { setError(errText(err, 'Could not add the phrase')); } finally { setBusy(false); }
  }
  async function addCommon() {
    setBusy(true); setError(null);
    try {
      for (const g of GROUPS) {
        for (const word of COMMON[g.value]) {
          try { await api.post('/transcription/phrases', { phrase: word, category: g.value }); } catch (err) {
            if (!(err instanceof ApiError) || err.status !== 409) throw err; // already on the list: left as it is
          }
        }
      }
    } catch (err) { setError(errText(err, 'Could not add all the words')); } finally { await load(); setBusy(false); }
  }
  async function remove(p: AlertPhraseView) {
    if (!await confirmDialog({ title: t('Remove "{phrase}"?', { phrase: p.phrase }), message: t('New calls are no longer flagged for it. Calls already flagged stay as they are.'), confirmLabel: t('Remove'), danger: true })) return;
    try { await api.delete(`/transcription/phrases/${p.id}`); await load(); } catch (err) { setError(errText(err, 'Could not remove the phrase')); }
  }

  return (
    <>
      <PageHeader title={t('Alert Phrases')} />
      <Notice>{t('A transcribed sentence is shown in the colour of its group when the agent or the customer says one of these; other sentences stay plain. Capital letters do not matter and only whole words count. A word can be written in English or in Hindi script depending on how it was heard, so add both spellings, for example "refund" and "रिफंड". To move a phrase to another group, remove it and add it again.')}</Notice>
      {error && <Alert>{error}</Alert>}
      <Card title={t('Phrases')} className="stack">
        <form className="inline-form" onSubmit={add}>
          <TextField label={t('New word or phrase')} value={phrase} onChange={(e) => setPhrase(e.target.value)} maxLength={100} autoComplete="off" />
          <SelectField label={t('Colour group')} value={category} onChange={(e) => setCategory(e.target.value as PhraseCategory)} options={GROUPS} />
          <Button disabled={busy || phrase.trim().length < 2}>{t('Add')}</Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={() => void addCommon()}>{busy ? t('Please wait…') : t('Add common words')}</Button>
        </form>
        <DataTable rows={rows} rowKey={(p) => p.id} empty={t('No phrases yet, so no call is flagged.')}
          columns={[
            { key: 'p', header: t('Word or phrase'), render: (p) => <span lang="mul"><PhraseBadge flag={p} /></span> },
            { key: 'g', header: t('Colour group'), render: (p) => GROUPS.find((g) => g.value === p.category)?.label ?? p.category },
            { key: 'd', header: t('Added'), render: (p) => new Date(p.createdAt).toLocaleDateString() },
            { key: 'x', header: '', render: (p) => <Button size="small" variant="secondary" onClick={() => void remove(p)}>{t('Remove')}</Button> },
          ]} />
      </Card>
    </>
  );
}
