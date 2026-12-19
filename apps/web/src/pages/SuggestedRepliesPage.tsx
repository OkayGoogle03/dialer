import { FormEvent, useCallback, useEffect, useId, useState } from 'react';
import type { SuggestedReplyView } from '@dialer/shared-types';
import { Alert, Button, Card, DataTable, PageHeader, SelectField, TextField, confirmDialog } from '@dialer/ui';
import { api, ApiError } from '../api/client';
import { errText, Notice } from '../components/kit';
import { NEXT_MARK, repliesNext, repliesNow } from '../transcription/suggest';
import { READY_SETS } from './readySets';
import { t } from '../i18n';

const PATH = '/transcription/replies';

/** The replies an agent is offered during a transcribed call, and what the customer says to bring each set up. */
export function SuggestedRepliesPage() {
  const [rows, setRows] = useState<SuggestedReplyView[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [topic, setTopic] = useState('');
  const [words, setWords] = useState('');
  const [replies, setReplies] = useState('');
  const [after, setAfter] = useState('');
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState(READY_SETS[0].value);
  const [error, setError] = useState<string | null>(null);
  const repliesId = useId();

  const load = useCallback(() => api.get<SuggestedReplyView[]>(PATH).then(setRows).catch((e) => setError(errText(e, 'Could not load the replies'))), []);
  useEffect(() => { void load(); }, [load]);

  const afterId = useId();

  const clear = () => { setEditing(null); setTopic(''); setWords(''); setReplies(''); setAfter(''); };
  const split = (text: string) => text.split('\n').map((r) => r.trim()).filter(Boolean);
  // both boxes are saved as one list; the ones for after the check carry a mark
  const lines = [...split(replies), ...split(after).map((r) => `${NEXT_MARK} ${r}`)];
  const ready = topic.trim().length >= 2 && split(replies).length > 0;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true); setError(null);
    const body = { topic, words: words.split(/[,\n]/).map((w) => w.trim()).filter(Boolean), replies: lines };
    try {
      await (editing ? api.put(`${PATH}/${editing}`, body) : api.post(PATH, body));
      clear(); await load();
    } catch (err) { setError(errText(err, 'Could not save')); } finally { setBusy(false); }
  }
  async function addStarter() {
    setBusy(true); setError(null);
    try {
      for (const s of READY_SETS.find((x) => x.value === kind)!.topics) {
        try { await api.post(PATH, s); } catch (err) {
          if (!(err instanceof ApiError) || err.status !== 409) throw err; // that topic is already there: left as it is
        }
      }
    } catch (err) { setError(errText(err, 'Could not add all the ready-made replies')); } finally { await load(); setBusy(false); }
  }
  function edit(r: SuggestedReplyView) {
    setEditing(r.id); setTopic(r.topic); setWords(r.words.join(', ')); setReplies(repliesNow(r.replies).join('\n')); setAfter(repliesNext(r.replies).join('\n')); setError(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  async function remove(r: SuggestedReplyView) {
    if (!await confirmDialog({ title: t('Remove "{topic}"?', { topic: r.topic }), message: t('Agents are no longer offered these replies. This cannot be undone.'), confirmLabel: t('Remove'), danger: true })) return;
    try { await api.delete(`${PATH}/${r.id}`); if (editing === r.id) clear(); await load(); } catch (err) { setError(errText(err, 'Could not remove the topic')); }
  }

  return (
    <>
      <PageHeader title={t('Suggested Replies')} />
      <Notice>{t('During a transcribed call, when the customer says one of a topic\'s words, its replies appear on the agent\'s screen to read out or put in their own words. Nothing is said to the customer by the system. A topic with no words is offered for any other question or complaint. Once the agent says they are checking, the "after checking" lines are shown instead. Write each reply in English, Hindi and Hinglish, one per line: the agent sees only those in the customer\'s language. Add a word in both English and Hindi script, depending on how it may be heard. Join words with + when they may come apart: "card + lost" also finds "my card got lost".')}</Notice>
      {error && <Alert>{error}</Alert>}
      <Card title={editing ? t('Change topic') : t('New topic')} className="stack">
        <form className="stack" onSubmit={save} style={{ maxWidth: 640 }}>
          <TextField label={t('Topic')} value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={80} autoComplete="off" />
          <TextField label={t('When the customer says (separate with commas)')} value={words} onChange={(e) => setWords(e.target.value)} autoComplete="off" />
          <div className="field">
            <label htmlFor={repliesId}>{t('Replies (one on each line, up to 18)')}</label>
            <textarea id={repliesId} rows={5} value={replies} onChange={(e) => setReplies(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor={afterId}>{t('What to say after checking (one on each line, up to 18)')}</label>
            <textarea id={afterId} rows={4} value={after} onChange={(e) => setAfter(e.target.value)} />
          </div>
          <div className="row">
            <Button disabled={busy || !ready}>{editing ? t('Save changes') : t('Add topic')}</Button>
            {editing && <Button type="button" variant="secondary" onClick={clear}>{t('Cancel')}</Button>}
          </div>
        </form>
      </Card>
      <Card title={t('Ready-made replies')} className="stack">
        <div className="stack" style={{ maxWidth: 640 }}>
          <SelectField label={t('Kind of business')} value={kind} onChange={(e) => setKind(e.target.value)} options={READY_SETS.map(({ value, label }) => ({ value, label }))} />
          <div className="row"><Button type="button" variant="secondary" disabled={busy} onClick={() => void addStarter()}>{busy ? t('Please wait…') : t('Add ready-made replies')}</Button></div>
        </div>
      </Card>
      <Card title={t('Topics')} className="stack">
        <DataTable rows={rows} rowKey={(r) => r.id} empty={t('No replies yet, so agents are offered nothing.')}
          columns={[
            { key: 't', header: t('Topic'), render: (r) => <strong>{r.topic}</strong> },
            { key: 'w', header: t('When the customer says'), render: (r) => r.words.length ? <span lang="mul">{r.words.join(', ')}</span> : <span className="hint">{t('Any other question')}</span> },
            { key: 'r', header: t('Replies'), render: (r) => <ul className="reply-list">{repliesNow(r.replies).map((x, i) => <li key={i} lang="mul">{x}</li>)}{repliesNext(r.replies).map((x, i) => <li key={`n${i}`} lang="mul"><span className="hint">{t('After checking:')}{' '}</span>{x}</li>)}</ul> },
            { key: 'x', header: '', render: (r) => <div className="row"><Button size="small" variant="secondary" onClick={() => edit(r)}>{t('Edit')}</Button><Button size="small" variant="secondary" onClick={() => void remove(r)}>{t('Remove')}</Button></div> },
          ]} />
      </Card>
    </>
  );
}
