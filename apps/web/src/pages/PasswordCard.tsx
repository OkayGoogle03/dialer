import { FormEvent, useState } from 'react';
import { t } from '../i18n';
import { Alert, Button, Card, TextField } from '@dialer/ui';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { errText } from '../components/kit';

/** My profile: change your own password. Other devices are signed out; this one stays signed in. */
export function PasswordCard() {
  const { me, reload } = useAuth();
  const rule = me?.password;
  const forced = !!rule?.changeRequired;
  const min = rule?.minLength ?? 12;
  const [open, setOpen] = useState(forced);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (next !== again) { setError(t('The two new passwords are not the same')); return; }
    setBusy(true); setError(null);
    try {
      const r = await api.post<{ accessToken: string }>('/auth/password', { currentPassword: current, newPassword: next });
      api.setAccessToken(r.accessToken);
      setDone(true); setOpen(false); setCurrent(''); setNext(''); setAgain('');
      if (forced) await reload(); // the session limited to changing the password becomes a full one
    } catch (err) { setError(errText(err, 'Could not change it')); } finally { setBusy(false); }
  }

  return (
    <Card title={t('Password')} className="stack">
      {forced && !done && <Alert>{t('Your password is older than your company allows ({maxAgeDays} days). Choose a new one to go on.', { maxAgeDays: rule?.maxAgeDays })}</Alert>}
      {done && <Alert tone="success">{t('Your password is changed. Other devices were signed out.')}</Alert>}
      {!forced && !open && !!rule?.maxAgeDays && <p className="hint" style={{ margin: 0 }}>{t('Your company asks for a new password every {maxAgeDays} days.', { maxAgeDays: rule.maxAgeDays })}</p>}
      {!open ? (
        <div><Button variant="secondary" onClick={() => { setOpen(true); setDone(false); }}>{t('Change password')}</Button></div>
      ) : (
        <form onSubmit={submit} style={{ maxWidth: 420 }}>
          {error && <Alert>{error}</Alert>}
          <TextField label={t('Current password')} type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
          <TextField label={t('New password')} type="password" autoComplete="new-password" required minLength={min} hint={t('At least {min} characters, including a letter and a digit.', { min })} value={next} onChange={(e) => setNext(e.target.value)} />
          <TextField label={t('Type the new password again')} type="password" autoComplete="new-password" required minLength={min} value={again} onChange={(e) => setAgain(e.target.value)} />
          <div className="row" style={{ gap: 8 }}>
            <Button busy={busy} disabled={busy || !current || next.length < min || !again}>{t('Change password')}</Button>
            {!forced && <Button type="button" variant="secondary" onClick={() => { setOpen(false); setError(null); }}>{t('Cancel')}</Button>}
          </div>
        </form>
      )}
    </Card>
  );
}
