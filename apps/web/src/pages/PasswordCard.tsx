import { FormEvent, useState } from 'react';
import { Alert, Button, Card, TextField } from '@dialer/ui';
import { api } from '../api/client';
import { errText } from '../components/kit';

/** My profile: change your own password. Other devices are signed out; this one stays signed in. */
export function PasswordCard() {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (next !== again) { setError('The two new passwords are not the same'); return; }
    setBusy(true); setError(null);
    try {
      const r = await api.post<{ accessToken: string }>('/auth/password', { currentPassword: current, newPassword: next });
      api.setAccessToken(r.accessToken);
      setDone(true); setOpen(false); setCurrent(''); setNext(''); setAgain('');
    } catch (err) { setError(errText(err, 'Could not change it')); } finally { setBusy(false); }
  }

  return (
    <Card title="Password" className="stack">
      {done && <Alert tone="success">Your password is changed. Other devices were signed out.</Alert>}
      {!open ? (
        <div><Button variant="secondary" onClick={() => { setOpen(true); setDone(false); }}>Change password</Button></div>
      ) : (
        <form onSubmit={submit} style={{ maxWidth: 420 }}>
          {error && <Alert>{error}</Alert>}
          <TextField label="Current password" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
          <TextField label="New password" type="password" autoComplete="new-password" required minLength={12} hint="At least 12 characters, including a letter and a digit." value={next} onChange={(e) => setNext(e.target.value)} />
          <TextField label="Type the new password again" type="password" autoComplete="new-password" required minLength={12} value={again} onChange={(e) => setAgain(e.target.value)} />
          <div className="row" style={{ gap: 8 }}>
            <Button busy={busy} disabled={busy || !current || next.length < 12 || !again}>Change password</Button>
            <Button type="button" variant="secondary" onClick={() => { setOpen(false); setError(null); }}>Cancel</Button>
          </div>
        </form>
      )}
    </Card>
  );
}
