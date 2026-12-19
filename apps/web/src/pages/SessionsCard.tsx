import { useCallback, useEffect, useState } from 'react';
import { t } from '../i18n';
import { Alert, Badge, Button, Card, confirmDialog } from '@dialer/ui';
import { api } from '../api/client';
import { errText } from '../components/kit';

interface Session { id: string; current: boolean; device: string; userAgent: string | null; ip: string | null; signedInAt: string; lastActiveAt: string }

/** My profile: where this person is signed in, with a way to sign any of those devices out. */
export function SessionsCard() {
  const [items, setItems] = useState<Session[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.get<Session[]>('/auth/sessions').then(setItems).catch((e) => setError(errText(e, 'Could not load your devices'))), []);
  useEffect(() => { void load(); }, [load]);

  async function run(action: () => Promise<string>) {
    setBusy(true); setError(null); setNotice(null);
    try { setNotice(await action()); await load(); } catch (e) { setError(errText(e, 'That did not work')); } finally { setBusy(false); }
  }
  const endOne = (s: Session) => run(async () => { await api.delete(`/auth/sessions/${s.id}`); return `${s.device} is signed out.`; });
  const endOthers = async () => {
    if (!(await confirmDialog({ title: t('Sign out all other devices?'), message: t('Every other browser, phone and the desktop app will have to sign in again. This device stays signed in.'), confirmLabel: t('Sign them out'), danger: true }))) return;
    void run(async () => { const r = await api.post<{ ended: number }>('/auth/sessions/end-others'); return r.ended ? `${r.ended} other device${r.ended === 1 ? ' was' : 's were'} signed out.` : 'No other device was signed in.'; });
  };
  const others = (items ?? []).filter((s) => !s.current).length;

  return (
    <Card title={t('Where you are signed in')} className="stack">
      <p className="hint" style={{ margin: 0 }}>{t('A device you sign out loses access within 15 minutes, and can sign in again only with your password. If you do not recognise a device, sign it out and change your password.')}</p>
      {error && <Alert>{error}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}
      {items && (
        <ul className="session-list">
          {items.map((s) => (
            <li key={s.id}>
              <div>
                <b title={s.userAgent ?? undefined}>{s.device}</b> {s.current && <Badge tone="ok">{t('This device')}</Badge>}
                <div className="hint">{s.ip ? t('Address {ip} · ', { ip: s.ip }) : ''}{t('signed in')}{' '}{new Date(s.signedInAt).toLocaleString()}{' '}{t('· last active about')}{' '}{new Date(s.lastActiveAt).toLocaleString()}</div>
              </div>
              {!s.current && <Button size="small" variant="secondary" disabled={busy} onClick={() => void endOne(s)}>{t('Sign out')}</Button>}
            </li>
          ))}
        </ul>
      )}
      {others > 0 && <div><Button variant="danger" disabled={busy} onClick={() => void endOthers()}>{t('Sign out all other devices')}</Button></div>}
    </Card>
  );
}
