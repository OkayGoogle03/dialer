import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { PasswordInput } from '@dialer/ui';
import { api } from '../api/client';
import { errText } from '../components/kit';
import { t } from '../i18n';

/** Where the link in the password e-mail lands. The link's secret is after the #, so it is never sent to a server in an address. */
export function ResetPasswordPage() {
  const [tenant] = useState(() => new URLSearchParams(location.search).get('tenant') ?? '');
  const [token] = useState(() => location.hash.slice(1));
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
      await api.post('/auth/password-link/use', { tenant, token, newPassword: next });
      setDone(true);
    } catch (err) { setError(errText(err, 'That did not work')); } finally { setBusy(false); }
  }

  return (
    <div className="auth-page">
      <div className="card auth-card">
        <h1>{t('Set a new password')}</h1>
        {done ? (
          <>
            <div className="success" role="status">{t('Your password is changed and you are signed out everywhere. Sign in with the new password.')}</div>
            <p><Link to="/login">{t('Go to sign in')}</Link></p>
          </>
        ) : !tenant || !token ? (
          <>
            <div className="error" role="alert">{t('This link is not complete. Open it again from the e-mail, or ask for a new one.')}</div>
            <p><Link to="/forgot-password">{t('Forgot password?')}</Link></p>
          </>
        ) : (
          <form onSubmit={submit} noValidate>
            {error && <div className="error" role="alert">{error}</div>}
            <div className="field"><label htmlFor="rp-new">{t('New password')}</label><PasswordInput id="rp-new" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required minLength={12} /><span className="hint">{t('At least 12 characters, including a letter and a digit.')}</span></div>
            <div className="field"><label htmlFor="rp-again">{t('Type the new password again')}</label><PasswordInput id="rp-again" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required minLength={12} /></div>
            <button className="btn" style={{ width: '100%' }} disabled={busy || next.length < 12 || !again}>{busy ? t('Changing…') : t('Change password')}</button>
            <p className="hint" style={{ marginTop: 16 }}><Link to="/login">{t('Back to sign in')}</Link></p>
          </form>
        )}
      </div>
    </div>
  );
}
