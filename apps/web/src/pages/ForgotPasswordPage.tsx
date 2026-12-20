import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { PasswordInput } from '@dialer/ui';
import { api } from '../api/client';
import { useSignInOptions } from '../auth/signInOptions';
import { errText } from '../components/kit';
import { t } from '../i18n';

/**
 * Forgot password. Where outgoing mail is set up, a link can be e-mailed. Without it (or instead), people who use two-step login prove it
 * is them with the code from their authenticator app (or a recovery code). Everyone else asks their administrator.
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
  const { emailLink } = useSignInOptions();
  const [byCode, setByCode] = useState(false);
  const [sent, setSent] = useState(false);
  const useMail = emailLink && !byCode;

  async function sendLink(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await api.post('/auth/password-link', { tenant, email });
      setSent(true);
    } catch (err) { setError(errText(err, 'That did not work')); } finally { setBusy(false); }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (next !== again) { setError(t('The two new passwords are not the same')); return; }
    setBusy(true); setError(null);
    try {
      await api.post('/auth/password-reset', { tenant, email, code: code.replace(/\s+/g, ''), newPassword: next });
      setDone(true);
    } catch (err) { setError(errText(err, 'That did not work')); } finally { setBusy(false); }
  }

  return (
    <div className="auth-page">
      <div className="card auth-card">
        <h1>{t('Reset your password')}</h1>
        {done ? (
          <>
            <div className="success" role="status">{t('Your password is changed and you are signed out everywhere. Sign in with the new password.')}</div>
            <p><Link to="/login">{t('Go to sign in')}</Link></p>
          </>
        ) : sent ? (
          <>
            <div className="success" role="status">{t('If that account exists, a link is on its way. It works once, for 30 minutes.')}</div>
            <p><Link to="/login">{t('Back to sign in')}</Link></p>
          </>
        ) : useMail ? (
          <form onSubmit={sendLink} noValidate>
            <p className="hint">{t('We will e-mail you a link to set a new password.')}</p>
            {error && <div className="error" role="alert">{error}</div>}
            <div className="field"><label htmlFor="fp-tenant">{t('Company ID')}</label><input id="fp-tenant" value={tenant} onChange={(e) => setTenant(e.target.value.trim().toLowerCase())} autoComplete="organization" required /></div>
            <div className="field"><label htmlFor="fp-email">{t('Email')}</label><input id="fp-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required /></div>
            <button className="btn" style={{ width: '100%' }} disabled={busy || !tenant || !email}>{busy ? t('Sending…') : t('E-mail me a link')}</button>
            <p className="hint" style={{ marginTop: 16 }}><button type="button" className="btn secondary" onClick={() => { setByCode(true); setError(null); }}>{t('Use the code from my authenticator app instead')}</button></p>
            <p className="hint"><Link to="/login">{t('Back to sign in')}</Link></p>
          </form>
        ) : (
          <form onSubmit={submit} noValidate>
            <p className="hint">{t('If you use two-step login, enter the six-digit code from your authenticator app (or one of your recovery codes) and choose a new password. If you do not use two-step login, ask your company administrator: they can set a new password for you under Users.')}</p>
            {error && <div className="error" role="alert">{error}</div>}
            <div className="field"><label htmlFor="fp-tenant">{t('Company ID')}</label><input id="fp-tenant" value={tenant} onChange={(e) => setTenant(e.target.value.trim().toLowerCase())} autoComplete="organization" required /></div>
            <div className="field"><label htmlFor="fp-email">{t('Email')}</label><input id="fp-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required /></div>
            <div className="field"><label htmlFor="fp-code">{t('Code from your authenticator app')}</label><input id="fp-code" value={code} onChange={(e) => setCode(e.target.value)} inputMode="text" autoComplete="one-time-code" required /></div>
            <div className="field"><label htmlFor="fp-new">{t('New password')}</label><PasswordInput id="fp-new" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required minLength={12} /><span className="hint">{t('At least 12 characters, including a letter and a digit.')}</span></div>
            <div className="field"><label htmlFor="fp-again">{t('Type the new password again')}</label><PasswordInput id="fp-again" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required minLength={12} /></div>
            <button className="btn" style={{ width: '100%' }} disabled={busy || !tenant || !email || code.trim().length < 6 || next.length < 12 || !again}>{busy ? t('Changing…') : t('Change password')}</button>
            <p className="hint" style={{ marginTop: 16 }}><Link to="/login">{t('Back to sign in')}</Link></p>
          </form>
        )}
      </div>
    </div>
  );
}
