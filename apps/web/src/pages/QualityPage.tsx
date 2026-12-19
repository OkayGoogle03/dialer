import { useCallback, useEffect, useState } from 'react';
import { t } from '../i18n';
import { Link, useSearchParams } from 'react-router-dom';
import { Alert, Button, Card, DataTable, PageHeader, SelectField, TextField } from '@dialer/ui';
import { api, QA_KINDS, QaCriterion, QaOverview, Sentiment } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { errText, Notice } from '../components/kit';

const SENTIMENT: Record<Sentiment, string> = { positive: t('Positive'), neutral: t('Neutral'), negative: t('Negative') };
const KIND: Record<QaCriterion['kind'], string> = {
  says: t('Agent should say'), avoids: t('Agent must not say'), talk_share: t('Share of the talk'), silences: t('Long silences'), overlaps: t('Talking over the customer'),
};
const PLACE = [{ value: 'any', label: t('Anywhere in the call') }, { value: 'start', label: t('At the start of the call') }, { value: 'end', label: t('At the end of the call') }];
const DAYS = [{ value: '7', label: t('Last 7 days') }, { value: '30', label: t('Last 30 days') }, { value: '90', label: t('Last 90 days') }];
const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
/** green, amber, red by score */
const level = (score: number) => (score >= 80 ? 'good' : score >= 60 ? 'fair' : 'poor');

export function QualityPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'scorecard' ? 'scorecard' : 'overview';
  return (
    <>
      <PageHeader title={t('Quality')} />
      <div className="seg page-tabs" role="group" aria-label={t('Quality sections')}>
        {([['overview', t('Scores')], ['scorecard', t('Scorecard')]] as const).map(([key, label]) => (
          <button key={key} type="button" aria-pressed={tab === key} onClick={() => setParams(key === 'overview' ? {} : { tab: key }, { replace: true })}>{label}</button>
        ))}
      </div>
      {tab === 'overview' ? <Scores /> : <Scorecard />}
    </>
  );
}

function Scores() {
  const [days, setDays] = useState('7');
  const [o, setO] = useState<QaOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(() => api.get<QaOverview>(`/quality/overview?days=${days}`).then((r) => { setO(r); setError(null); }).catch((e) => setError(errText(e, 'Could not load the scores'))), [days]);
  useEffect(() => { void load(); }, [load]);

  async function scoreNew() {
    setBusy(true); setNote(null);
    try {
      const r = await api.post<{ scored: number; remaining: number }>('/quality/score-pending');
      setNote(r.scored === 0 ? 'Nothing to score.' : `Scored ${r.scored} call${r.scored === 1 ? '' : 's'}${r.remaining ? `; ${r.remaining} more are waiting, press the button again` : ''}.`);
      await load();
    } catch (e) { setError(errText(e, 'Could not score the calls')); } finally { setBusy(false); }
  }

  return (
    <>
      <Notice>{t('Each call that has a saved transcript is scored against your scorecard, and the customer\'s mood is read from their own words. It follows the words the scorecard lists, not their meaning, so it can miss a way of saying something. Scores of calls older than 90 days are kept, but they can no longer be scored again.')}</Notice>
      {error && <Alert>{error}</Alert>}
      <div className="row" style={{ marginBottom: 12, alignItems: 'flex-end' }}>
        <SelectField label={t('Show')} value={days} onChange={(e) => setDays(e.target.value)} options={DAYS} />
        <Button busy={busy} variant={o && o.pending > 0 ? 'primary' : 'secondary'} onClick={() => void scoreNew()}>{o && o.pending > 0 ? t('Score {pending} new call(s)', { pending: o.pending }) : t('Score new calls')}</Button>
        {note && <span className="hint">{note}</span>}
      </div>
      <div className="stats">
        <div className="stat"><div className="hint">{t('Calls scored')}</div><div className="stat-value">{o?.count ?? '…'}</div></div>
        <div className="stat"><div className="hint">{t('Average score')}</div><div className="stat-value">{o ? (o.averageScore ?? '—') : '…'}</div></div>
        <div className="stat ok"><div className="hint">{t('Positive customers')}</div><div className="stat-value">{o?.sentiment.positive ?? '…'}</div></div>
        <div className="stat"><div className="hint">{t('Neutral')}</div><div className="stat-value">{o?.sentiment.neutral ?? '…'}</div></div>
        <div className="stat off"><div className="hint">{t('Negative customers')}</div><div className="stat-value">{o?.sentiment.negative ?? '…'}</div></div>
      </div>
      <Card title={t('Agents')} className="stack">
        <DataTable rows={o?.agents ?? null} rowKey={(a) => a.userId ?? 'none'} empty={t('No call has been scored in this time.')}
          columns={[
            { key: 'n', header: t('Agent'), render: (a) => <strong>{a.name}</strong> },
            { key: 'c', header: t('Calls'), render: (a) => a.count },
            { key: 's', header: t('Average score'), render: (a) => <span className={`qa-score ${level(a.averageScore)}`}>{a.averageScore}</span> },
          ]} />
      </Card>
      <Card title={t('Scorecard criteria, weakest first')} className="stack">
        <DataTable rows={o?.criteria ?? null} rowKey={(c) => c.name} empty={t('Nothing yet.')}
          columns={[
            { key: 'n', header: t('Criterion'), render: (c) => c.name },
            { key: 'c', header: t('Calls'), render: (c) => c.count },
            { key: 'p', header: t('Passed'), render: (c) => <span className={`qa-score ${level(c.passRate)}`}>{c.passRate}%</span> },
          ]} />
      </Card>
      <Card title={t('Calls')} className="stack">
        <DataTable rows={o?.calls ?? null} rowKey={(c) => c.callId} empty={t('No call has been scored in this time.')}
          columns={[
            { key: 't', header: t('When'), render: (c) => when(c.startedAt) },
            { key: 'a', header: t('Agent'), render: (c) => c.agentName ?? '—' },
            { key: 's', header: t('Score'), render: (c) => <span className={`qa-score ${level(c.score)}`}>{c.score}</span> },
            { key: 'm', header: t('Customer'), render: (c) => SENTIMENT[c.sentiment] },
            { key: 'd', header: '', render: (c) => <Link to={`/call-history/${c.callId}`}>{t('Open')}</Link> },
          ]} />
      </Card>
    </>
  );
}

const blank = (): QaCriterion => ({ name: '', kind: 'says', phrases: [], place: 'any', seconds: null, min: null, max: null, weight: 10 });
const asNumber = (v: string) => (v.trim() === '' ? null : Number(v));

function Scorecard() {
  const { can } = useAuth();
  const manage = can('tenant:manage');
  const [list, setList] = useState<QaCriterion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => { api.get<QaCriterion[]>('/quality/criteria').then(setList).catch((e) => setError(errText(e, 'Could not load the scorecard'))); }, []);

  const change = (i: number, patch: Partial<QaCriterion>) => { setList((l) => l!.map((c, n) => (n === i ? { ...c, ...patch } : c))); setSaved(false); };
  const total = list?.reduce((n, c) => n + (Number(c.weight) || 0), 0) ?? 0;

  async function save() {
    setBusy(true); setError(null);
    try { setList(await api.put<QaCriterion[]>('/quality/criteria', { criteria: list })); setSaved(true); } catch (e) { setError(errText(e, 'Could not save the scorecard')); } finally { setBusy(false); }
  }
  async function starter() {
    setBusy(true); setError(null);
    try { setList(await api.post<QaCriterion[]>('/quality/criteria/starter')); } catch (e) { setError(errText(e, 'Could not add the starter scorecard')); } finally { setBusy(false); }
  }

  return (
    <>
      <Notice>{t('The scorecard is what a call is scored against. A call\'s score is the share of the total weight it earned. Each criterion\'s result is kept with the score, so changing the scorecard does not change old scores; score a call again to use the new one.')}</Notice>
      {error && <Alert>{error}</Alert>}
      {list && list.length === 0 && manage && <div className="row" style={{ marginBottom: 12 }}><Button busy={busy} onClick={() => void starter()}>{t('Add a starter scorecard')}</Button></div>}
      {list?.map((c, i) => (
        <Card key={i} title={c.name || t('Criterion {n}', { n: i + 1 })}>
          <div className="stack" style={{ maxWidth: 640 }}>
            <TextField label={t('Name')} value={c.name} disabled={!manage} maxLength={100} onChange={(e) => change(i, { name: e.target.value })} autoComplete="off" />
            <SelectField label={t('What it checks')} value={c.kind} onChange={(e) => change(i, { kind: e.target.value as QaCriterion['kind'] })} options={QA_KINDS.map((k) => ({ value: k, label: KIND[k] }))} />
            {(c.kind === 'says' || c.kind === 'avoids') && (
              <div className="field">
                <label htmlFor={`qa-p-${i}`}>{t('Phrases (one on each line, English or Hindi)')}</label>
                <textarea id={`qa-p-${i}`} rows={4} disabled={!manage} value={c.phrases.join('\n')} onChange={(e) => change(i, { phrases: e.target.value.split('\n') })} />
              </div>
            )}
            {c.kind === 'says' && (
              <div className="row">
                <SelectField label={t('Where')} value={c.place} onChange={(e) => change(i, { place: e.target.value as QaCriterion['place'] })} options={PLACE} />
                {c.place !== 'any' && <TextField label={t('Within seconds')} type="number" min={5} max={600} value={c.seconds ?? ''} disabled={!manage} onChange={(e) => change(i, { seconds: asNumber(e.target.value) })} />}
              </div>
            )}
            {c.kind === 'talk_share' && (
              <div className="row">
                <TextField label={t('Agent speaks at least (%)')} type="number" min={0} max={100} value={c.min ?? ''} disabled={!manage} onChange={(e) => change(i, { min: asNumber(e.target.value) })} />
                <TextField label={t('at most (%)')} type="number" min={0} max={100} value={c.max ?? ''} disabled={!manage} onChange={(e) => change(i, { max: asNumber(e.target.value) })} />
              </div>
            )}
            {(c.kind === 'silences' || c.kind === 'overlaps') && <TextField label={c.kind === 'silences' ? t('Most long silences allowed') : t('Most times talking over allowed')} type="number" min={0} max={50} value={c.max ?? ''} disabled={!manage} onChange={(e) => change(i, { max: asNumber(e.target.value) })} />}
            <TextField label={t('Weight (1 to 100)')} type="number" min={1} max={100} value={c.weight} disabled={!manage} onChange={(e) => change(i, { weight: Number(e.target.value) })} />
            {manage && <div className="row"><Button size="small" variant="danger" onClick={() => { setList(list.filter((_, n) => n !== i)); setSaved(false); }}>{t('Remove')}</Button></div>}
          </div>
        </Card>
      ))}
      {list && manage && (
        <div className="row" style={{ marginTop: 12, alignItems: 'center' }}>
          <Button variant="secondary" disabled={list.length >= 30} onClick={() => { setList([...list, blank()]); setSaved(false); }}>{t('Add a criterion')}</Button>
          <Button busy={busy} disabled={list.length === 0 && saved} onClick={() => void save()}>{t('Save scorecard')}</Button>
          <span className="hint">{list.length}{' '}{t('criteria, total weight')}{' '}{total}{saved ? t(' · saved') : ''}</span>
        </div>
      )}
    </>
  );
}
