import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { PasswordInput } from '@dialer/ui';
import { api } from '../api/client';
import { errText } from '../components/kit';

/**
 * Forgot password. There is no e-mail to send a reset link, so people who use two-step login prove it is them with the code from their
 * authenticator app (or a recovery code). Everyone else asks their administrator, who sets a new password under Users.
 */
export function ForgotPasswordPage() {
  const [tenant, setTenant] = useState(() => new URLSearchParams(location.search).get('tenant') ?? '');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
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
      await api.post('/auth/password-reset', { tenant, email, code: code.replace(/\s+/g, ''), newPassword: next });
      setDone(true);
    } catch (err) { setError(errText(err, 'That did not work')); } finally { setBusy(false); }
  }

  return (
    <div className="auth-page">
      <div className="card auth-card">
        <h1>Reset your password</h1>
        {done ? (
          <>
            <div className="success" role="status">Your password is changed and you are signed out everywhere. Sign in with the new password.</div>
            <p><Link to="/login">Go to sign in</Link></p>
          </>
        ) : (
          <form onSubmit={submit} noValidate>
            <p className="hint">If you use two-step login, enter the six-digit code from your authenticator app (or one of your recovery codes) and choose a new password. If you do not use two-step login, ask your company administrator: they can set a new password for you under Users.</p>
            {error && <div className="error" role="alert">{error}</div>}
            <div className="field"><label htmlFor="fp-tenant">Company ID</label><input id="fp-tenant" value={tenant} onChange={(e) => setTenant(e.target.value.trim().toLowerCase())} autoComplete="organization" required /></div>
            <div className="field"><label htmlFor="fp-email">Email</label><input id="fp-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required /></div>
            <div className="field"><label htmlFor="fp-code">Code from your authenticator app</label><input id="fp-code" value={code} onChange={(e) => setCode(e.target.value)} inputMode="text" autoComplete="one-time-code" required /></div>
            <div className="field"><label htmlFor="fp-new">New password</label><PasswordInput id="fp-new" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required minLength={12} /><span className="hint">At least 12 characters, including a letter and a digit.</span></div>
            <div className="field"><label htmlFor="fp-again">Type the new password again</label><PasswordInput id="fp-again" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required minLength={12} /></div>
            <button className="btn" style={{ width: '100%' }} disabled={busy || !tenant || !email || code.trim().length < 6 || next.length < 12 || !again}>{busy ? 'Changing…' : 'Change password'}</button>
            <p className="hint" style={{ marginTop: 16 }}><Link to="/login">Back to sign in</Link></p>
          </form>
        )}
      </div>
    </div>
  );
}
