import { useEffect, useState } from 'react';
import { Alert, Button } from '@dialer/ui';
import { api } from '../api/client';
import { errText } from '../components/kit';
import { t } from '../i18n';

interface Rating { score: number | null; comment?: string | null }

/** What the customer said the call was worth, 1 to 5, written down by the agent (or a supervisor) after the call. */
export function CallRating({ callId }: { callId: string }) {
  const [saved, setSaved] = useState<Rating | null | undefined>(undefined);
  const [score, setScore] = useState(0);
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    setSaved(undefined); setDone(false);
    api.get<Rating>(`/call-history/${callId}/csat`).then((r) => { setSaved(r); setScore(r.score ?? 0); setComment(r.comment ?? ''); }).catch(() => setSaved(null));
  }, [callId]);

  async function save() {
    setBusy(true); setError(null); setDone(false);
    try { setSaved(await api.put<Rating>(`/call-history/${callId}/csat`, { score, ...(comment.trim() ? { comment } : {}) })); setDone(true); } catch (e) { setError(errText(e, 'Could not save the rating')); } finally { setBusy(false); }
  }

  if (saved === undefined || saved === null) return null; // not this person's call, or still loading
  return (
    <div className="stack">
      <p className="hint" style={{ margin: 0 }}>{saved.score ? t('The customer\'s rating of this call.') : t('Ask the customer how the call was, and write down what they say.')}</p>
      {error && <Alert>{error}</Alert>}
      <div className="chatw-stars" role="radiogroup" aria-label={t('Customer rating')}>
        {[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" role="radio" aria-checked={score === n} aria-label={t('{n} of 5', { n })} className={n <= score ? 'on' : ''} onClick={() => setScore(n)} style={{ color: n <= score ? '#e0a100' : undefined }}>★</button>)}
      </div>
      <input aria-label={t('Comment')} placeholder={t('What the customer said (optional)')} maxLength={300} value={comment} onChange={(e) => setComment(e.target.value)} />
      <div className="row"><Button busy={busy} disabled={!score} onClick={() => void save()}>{t('Save rating')}</Button>{done && <span className="hint">{t('Saved.')}</span>}</div>
    </div>
  );
}
