import { useEffect, useState } from 'react';
import { Check, X } from 'lucide-react';
import { Alert, Button } from '@dialer/ui';
import { api, QaEvaluation } from '../api/client';
import { errText } from '../components/kit';
import { t } from '../i18n';

const SENTIMENT = { positive: t('Positive'), neutral: t('Neutral'), negative: t('Negative') } as const;
const level = (score: number) => (score >= 80 ? 'good' : score >= 60 ? 'fair' : 'poor');

/** The score of a call against the company's scorecard, criterion by criterion, and the customer's mood. A supervisor can score or re-score it. */
export function CallQuality({ callId, canScore }: { callId: string; canScore: boolean }) {
  const [e, setE] = useState<QaEvaluation | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setE(undefined);
    api.get<QaEvaluation | { score: null }>(`/quality/calls/${callId}`).then((r) => setE(r.score === null ? null : (r as QaEvaluation))).catch(() => setE(null));
  }, [callId]);

  async function score() {
    setBusy(true); setError(null);
    try { setE(await api.post<QaEvaluation>(`/quality/calls/${callId}/evaluate`)); } catch (err) { setError(errText(err, 'Could not score the call')); } finally { setBusy(false); }
  }

  if (e === undefined) return <p className="hint">{t('Loading…')}</p>;
  return (
    <>
      {error && <Alert>{error}</Alert>}
      {e ? (
        <>
          <p style={{ margin: '0 0 8px' }}>
            <span className={`qa-score big ${level(e.score)}`}>{e.score}</span> <span className="hint">{t('out of 100 · customer')}{' '}{SENTIMENT[e.sentiment].toLowerCase()}</span>
          </p>
          <ul className="qa-results">
            {e.results.map((r) => (
              <li key={r.name} className={r.passed ? 'pass' : 'fail'}>
                {r.passed ? <Check size={16} aria-label={t('Passed')} /> : <X size={16} aria-label={t('Not passed')} />}
                <span><b>{r.name}</b> <span className="hint">{t('· {note} · weight {weight}', { note: r.note, weight: r.weight })}</span></span>
              </li>
            ))}
          </ul>
          <p className="hint" style={{ margin: '8px 0 0' }}>{t('Scored')}{' '}{new Date(e.evaluatedAt).toLocaleString()}</p>
        </>
      ) : <p className="hint" style={{ margin: 0 }}>{t('This call has not been scored.')}</p>}
      {canScore && <div className="row" style={{ marginTop: 8 }}><Button size="small" variant="secondary" busy={busy} onClick={() => void score()}>{e ? t('Score again') : t('Score this call')}</Button></div>}
    </>
  );
}
