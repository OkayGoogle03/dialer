import { FormEvent, useEffect, useState } from 'react';
import { t } from '../i18n';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, ApiError, Branding } from '../api/client';
import { SLUG_RE } from '@dialer/validation';
import { PasswordInput } from '@dialer/ui';
import { IDLE_FLAG } from '../components/IdleGuard';
import { applyBranding, useAuth } from '../auth/AuthContext';
import { useSignInOptions } from '../auth/signInOptions';

const TENANT_KEY = 'dialer.lastTenant';

/** What Google or Microsoft sign-in left after the # on the way back: a second step to do, or why it did not work. */
function readReturn(): { challenge: string | null; error: string | null } {
  const [key, value] = location.hash.slice(1).split('=');
  if (key === 'two-step' && value) return { challenge: value, error: null };
  if (key !== 'sso') return { challenge: null, error: null };
  return {
    challenge: null,
    error: value === 'expired' ? t('That sign-in took too long. Try again.') : t('That sign-in did not work. Check the company ID, and that your account here uses the same e-mail address.'),
  };
}

function readStoredTenant(): string {
  try { return localStorage.getItem(TENANT_KEY) ?? ''; } catch { return ''; }
}

export function LoginPage() {
  const { login, loginTwoStep } = useAuth();
  const [returned] = useState(readReturn);
  const [challenge, setChallenge] = useState<string | null>(returned.challenge);
  const options = useSignInOptions();
  useEffect(() => { if (location.hash) history.replaceState(history.state, '', location.pathname + location.search); }, []);
  const [code, setCode] = useState('');
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [tenant, setTenant] = useState(params.get('tenant') ?? readStoredTenant());
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(returned.error);
  const [busy, setBusy] = useState(false);
  const [branding, setBranding] = useState<(Branding & { tenantName: string }) | null>(null);
  // signed out for inactivity: said once, on this visit to the page
  const [idleOut] = useState(() => sessionStorage.getItem(IDLE_FLAG) === '1');
  useEffect(() => { sessionStorage.removeItem(IDLE_FLAG); }, []);

  // White-label: fetch the tenant's public branding once a valid slug is entered.
  useEffect(() => {
    if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(tenant)) { setBranding(null); return; }
    const t = setTimeout(() => {
      api.get<Branding & { tenantName: string }>(`/public/branding?tenant=${encodeURIComponent(tenant)}`)
        .then((b) => { setBranding(b); applyBranding({ primary: b.primaryColor, secondary: b.secondaryColor, accent: b.accentColor }); })
        .catch(() => setBranding(null));
    }, 300);
    return () => clearTimeout(t);
  }, [tenant]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!SLUG_RE.test(tenant)) {
      setError(t('Company ID is the short ID of your company, not its display name: lowercase letters, digits and hyphens, no spaces (for example "demo"). Platform administrators use "platform".'));
      return;
    }
    setBusy(true);
    try {
      const next = await login(tenant, email, password);
      try { localStorage.setItem(TENANT_KEY, tenant); } catch { /* storage unavailable */ }
      if (next) { setChallenge(next.challenge); setPassword(''); setCode(''); } else navigate('/', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError && err.status === 429 ? t('Too many attempts. Please wait a minute.') : err instanceof ApiError ? err.message : t('Unable to reach the server'));
    } finally {
      setBusy(false);
    }
  }

  function signInWith(provider: 'google' | 'microsoft') {
    if (!SLUG_RE.test(tenant)) { setError(t('Enter your company ID first.')); return; }
    try { localStorage.setItem(TENANT_KEY, tenant); } catch { /* storage unavailable */ }
    location.assign(`/api/v1/auth/sso/${provider}/start?tenant=${encodeURIComponent(tenant)}`);
  }

  async function onCode(e: FormEvent) {
    e.preventDefault();
    if (!challenge) return;
    setError(null); setBusy(true);
    try { await loginTwoStep(challenge, code.trim()); navigate('/', { replace: true }); } catch (err) {
      if (err instanceof ApiError && /expired/i.test(err.message)) { setChallenge(null); setError(err.message); } // the five minutes ran out: back to the password
      else setError(err instanceof ApiError && err.status === 429 ? t('Too many attempts. Please wait a minute.') : err instanceof ApiError ? err.message : t('Unable to reach the server.'));
    } finally { setBusy(false); }
  }

  if (challenge) {
    return (
      <div className="auth-page">
        <form className="card auth-card" onSubmit={onCode} noValidate>
          <h1>{t('Enter your code')}</h1>
          {error && <div className="error" role="alert">{error}</div>}
          <p className="hint" style={{ marginTop: 0 }}>{t('Open your authenticator app and type the six-digit code for this account. If you lost your phone, type one of your recovery codes.')}</p>
          <div className="field">
            <label htmlFor="code">{t('Code')}</label>
            <input id="code" value={code} onChange={(e) => setCode(e.target.value)} inputMode="text" autoComplete="one-time-code" autoFocus maxLength={12} required />
          </div>
          <button className="btn" style={{ width: '100%' }} disabled={busy || code.trim().length < 6}>{busy ? t('Checking…') : t('Sign in')}</button>
          <p className="hint" style={{ marginTop: 16 }}><a href="/login" onClick={(e) => { e.preventDefault(); setChallenge(null); setError(null); }}>{t('Back to password')}</a></p>
        </form>
      </div>
    );
  }

  return (
    <div className="auth-page">
      <form className="card auth-card" onSubmit={onSubmit} noValidate>
        {branding?.logoUrl && <img className="logo" src={branding.logoUrl} alt={t('{tenantName} logo', { tenantName: branding.tenantName })} />}
        <h1>{branding ? t('Sign in to {name}', { name: branding.productName }) : t('Sign in')}</h1>
        {idleOut && !error && <div className="success" role="status">{t('You were signed out because nothing happened for a while. Sign in again to go on.')}</div>}
        {error && <div className="error" role="alert">{error}</div>}
        <div className="field">
          <label htmlFor="tenant">{t('Company ID')}</label>
          <input id="tenant" value={tenant} onChange={(e) => setTenant(e.target.value.trim().toLowerCase())} autoComplete="organization" required />
          {branding ? <span className="hint">{branding.tenantName}</span> : <span className="hint">{t('Short ID, no spaces. Platform administrators: platform')}</span>}
        </div>
        <div className="field">
          <label htmlFor="email">{t('Email')}</label>
          <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required />
        </div>
        <div className="field">
          <label htmlFor="password">{t('Password')}</label>
          <PasswordInput id="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </div>
        <button className="btn" style={{ width: '100%' }} disabled={busy || !tenant || !email || !password}>
          {busy ? t('Signing in…') : t('Sign in')}
        </button>
        {options.google && <button type="button" className="btn secondary" style={{ width: '100%', marginTop: 8 }} onClick={() => signInWith('google')}>{t('Sign in with Google')}</button>}
        {options.microsoft && <button type="button" className="btn secondary" style={{ width: '100%', marginTop: 8 }} onClick={() => signInWith('microsoft')}>{t('Sign in with Microsoft')}</button>}
        <p className="hint" style={{ marginTop: 16 }}><Link to={tenant ? `/forgot-password?tenant=${encodeURIComponent(tenant)}` : '/forgot-password'}>{t('Forgot password?')}</Link></p>
      </form>
    </div>
  );
}
