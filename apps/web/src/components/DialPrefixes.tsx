import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, DataTable, SelectField, TextField, confirmDialog } from '@dialer/ui';
import { api } from '../api/client';
import type { CallServerView } from '../api/types';
import { errText } from './kit';
import { t } from '../i18n';

interface Prefix { callServerId: string; callServerName: string; prefix: string; label: string | null; source: 'manual' | 'call_list' | 'shared' }

/** The saved dial prefixes of each call server: added here, or taken automatically from imported call lists. */
export function DialPrefixes({ servers }: { servers: CallServerView[] }) {
  const [items, setItems] = useState<Prefix[] | null>(null);
  const [serverId, setServerId] = useState('');
  const [prefix, setPrefix] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = servers.some((s) => s.id === serverId) ? serverId : servers[0]?.id ?? '';

  const load = useCallback(async () => {
    try {
      const r = await api.get<{ items: Prefix[]; shared?: { prefix: string; label: string | null }[] }>('/dial-prefixes');
      setItems([...r.items, ...(r.shared ?? []).map((p) => ({ ...p, callServerId: '', callServerName: '', source: 'shared' as const }))]);
      setError(null);
    } catch (e) { setError(errText(e, 'Failed to load prefixes')); }
  }, []);
  useEffect(() => { void load(); }, [load, servers]);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!/^[0-9]{1,6}$/.test(prefix.trim())) return setError(t('A prefix is 1-6 digits'));
    setBusy(true); setError(null);
    try {
      await api.post('/dial-prefixes', { callServerId: chosen, prefix: prefix.trim(), ...(label.trim() ? { label: label.trim() } : {}) });
      setPrefix(''); setLabel(''); await load();
    } catch (err) { setError(errText(err, 'Could not add the prefix')); } finally { setBusy(false); }
  }

  async function remove(p: Prefix) {
    if (!(await confirmDialog({ title: t('Remove prefix {prefix}?', { prefix: p.prefix }), message: t('It is removed from {callServerName}. Call list rows keep their own prefix.', { callServerName: p.callServerName }), confirmLabel: t('Remove'), danger: true }))) return;
    try { await api.post('/dial-prefixes/delete', { callServerId: p.callServerId, prefix: p.prefix }); await load(); } catch (e) { setError(errText(e, 'Remove failed')); }
  }

  return (
    <Card title={t('Dial prefixes')} className="stack">
      <p className="hint" style={{ margin: 0 }}>{t('Agents can pick these on the Softphone. Prefixes in an imported call list are added here automatically, and each call list row is dialled with its own prefix.')}</p>
      {error && <Alert>{error}</Alert>}
      {servers.length ? (
        <form className="inline-form" onSubmit={add} noValidate>
          <SelectField label={t('Call server')} value={chosen} onChange={(e) => setServerId(e.target.value)} options={servers.map((s) => ({ value: s.id, label: s.name }))} />
          <TextField label={t('Prefix (1-6 digits)')} value={prefix} onChange={(e) => setPrefix(e.target.value)} inputMode="numeric" autoComplete="off" />
          <TextField label={t('Name (optional)')} value={label} onChange={(e) => setLabel(e.target.value)} autoComplete="off" />
          <div className="row inline-actions"><Button busy={busy} disabled={!prefix.trim()}>{t('Add prefix')}</Button></div>
        </form>
      ) : <span className="hint">{t('Add a call server first.')}</span>}
      <DataTable rows={items} rowKey={(p) => `${p.callServerId}-${p.prefix}`} empty={t('No saved prefixes yet.')}
        columns={[
          { key: 'p', header: t('Prefix'), render: (p) => <strong>{p.prefix}</strong> },
          { key: 'n', header: t('Name'), render: (p) => p.label ?? '—' },
          { key: 's', header: t('Call server'), render: (p) => (p.source === 'shared' ? t('All call servers') : p.callServerName) },
          { key: 'f', header: t('Added from'), render: (p) => (p.source === 'shared' ? t('Shared list') : p.source === 'call_list' ? 'Call list' : 'Added here') },
          { key: 'a', header: '', render: (p) => (p.source === 'shared' ? null : <Button size="small" variant="danger" onClick={() => void remove(p)}>{t('Remove')}</Button>) },
        ]} />
    </Card>
  );
}
