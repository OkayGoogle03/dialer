import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, EmptyState, PageHeader, TextField, confirmDialog } from '@dialer/ui';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { errText } from '../components/kit';
import { t } from '../i18n';

interface Article { id: string; title: string; body: string; tags: string | null; active: boolean; public: boolean }
const EMPTY = { id: '', title: '', tags: '', body: '', active: true, public: false };

/** Look something up during a call or chat. People who may manage the company also write the articles here. */
export function KnowledgePage() {
  const { can } = useAuth();
  const writer = can('tenant:manage');
  const [q, setQ] = useState('');
  const [data, setData] = useState<{ total: number; items: Article[] } | null>(null);
  const [form, setForm] = useState<typeof EMPTY | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api.get<{ total: number; items: Article[] }>(`/knowledge?q=${encodeURIComponent(q)}`)
    .then((r) => { setData(r); setError(null); }).catch((e) => setError(errText(e, 'Could not load the articles'))), [q]);
  useEffect(() => { const timer = setTimeout(() => void load(), q ? 300 : 0); return () => clearTimeout(timer); }, [load, q]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    setBusy(true); setError(null);
    const body = { title: form.title, body: form.body, tags: form.tags, active: form.active, public: form.public };
    try {
      if (form.id) await api.put(`/knowledge/${form.id}`, body); else await api.post('/knowledge', body);
      setForm(null); await load();
    } catch (x) { setError(errText(x, 'Could not save the article')); } finally { setBusy(false); }
  }
  async function remove(a: Article) {
    if (!(await confirmDialog({ title: t('Delete this article?'), message: t('"{name}" is removed for everyone.', { name: a.title }), confirmLabel: t('Delete'), danger: true }))) return;
    try { await api.delete(`/knowledge/${a.id}`); await load(); } catch (x) { setError(errText(x, 'Delete failed')); }
  }

  return (
    <div className="stack">
      <PageHeader title={t('Knowledge Base')} actions={writer && !form ? <Button onClick={() => setForm(EMPTY)}>{t('New article')}</Button> : undefined} />
      {error && <Alert>{error}</Alert>}
      {form && (
        <Card title={form.id ? t('Change article') : t('New article')}>
          <form className="stack" onSubmit={(e) => void save(e)}>
            <TextField label={t('Title')} value={form.title} maxLength={150} required onChange={(e) => setForm({ ...form, title: e.target.value })} />
            <TextField label={t('Tags (optional)')} value={form.tags} maxLength={200} onChange={(e) => setForm({ ...form, tags: e.target.value })} />
            <label className="field"><span>{t('Text')}</span>
              <textarea rows={10} value={form.body} maxLength={10000} required onChange={(e) => setForm({ ...form, body: e.target.value })} />
            </label>
            <label className="choice"><input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> {t('Agents can see it')}</label>
            <label className="choice"><input type="checkbox" checked={form.public} onChange={(e) => setForm({ ...form, public: e.target.checked })} /> {t('Show to website visitors in the chat')}</label>
            <div className="row"><Button type="submit" busy={busy} disabled={!form.title.trim() || !form.body.trim()}>{t('Save')}</Button><Button type="button" variant="secondary" onClick={() => setForm(null)}>{t('Cancel')}</Button></div>
          </form>
        </Card>
      )}
      <Card className="stack">
        <TextField label={t('Search the articles')} value={q} onChange={(e) => setQ(e.target.value)} />
        {data && data.items.length === 0 && <EmptyState>{q ? t('Nothing matches. Try fewer or other words.') : t('No articles yet.')}</EmptyState>}
        {data?.items.map((a) => (
          <details key={a.id}>
            <summary><strong>{a.title}</strong>{a.tags && <span className="hint"> · {a.tags}</span>} {!a.active && <Badge tone="off">{t('Hidden')}</Badge>} {a.active && a.public && <Badge>{t('On website')}</Badge>}</summary>
            <p style={{ whiteSpace: 'pre-wrap' }}>{a.body}</p>
            {writer && <div className="row"><Button size="small" variant="secondary" onClick={() => { setForm({ id: a.id, title: a.title, tags: a.tags ?? '', body: a.body, active: a.active, public: a.public }); window.scrollTo(0, 0); }}>{t('Edit')}</Button><Button size="small" variant="danger" onClick={() => void remove(a)}>{t('Delete')}</Button></div>}
          </details>
        ))}
        {data && data.total > data.items.length && <p className="hint">{t('Showing the first {n} of {total}. Search to narrow them down.', { n: data.items.length, total: data.total })}</p>}
      </Card>
    </div>
  );
}
