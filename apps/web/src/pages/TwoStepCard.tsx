import { FormEvent, useCallback, useEffect, useState } from 'react';
import { t } from '../i18n';
import { plural } from '../i18n';
import { QrImage } from '../components/QrImage';
import { Alert, Button, Card, TextField } from '@dialer/ui';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { errText } from '../components/kit';

interface Status { enabled: boolean; recoveryCodesLeft: number; required: boolean }
/** The secret in groups of four, easier to type into an app. */
const grouped = (s: string) => s.replace(/(.{4})/g, '$1 ').trim();

/** My profile: switch two-step login on, see how many recovery codes are left, get new ones, or switch it off. */
export function TwoStepCard() {
  const { me, reload } = useAuth();
  const [status, setStatus] = useState<Status | null>(null);
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [mode, setMode] = useState<'off' | 'renew' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api.get<Status>('/auth/two-step').then(setStatus).catch((e) => setError(errText(e, 'Could not load'))), []);
  useEffect(() => { void load(); }, [load]);

  async function run(action: () => Promise<void>) {
    setBusy(true); setError(null);
    try { await action(); } catch (e) { setError(errText(e, 'That did not work')); } finally { setBusy(false); }
  }
  const start = () => run(async () => { setSetup(await api.post('/auth/two-step/setup')); setCode(''); });
  const confirm = (e: FormEvent) => { e.preventDefault(); void run(async () => {
    const r = await api.post<{ recoveryCodes: string[] }>('/auth/two-step/confirm', { code });
    setCodes(r.recoveryCodes); setSetup(null); setCode('');
    await load();
  }); };
  const finishSetup = () => run(async () => { setCodes(null); await reload(); }); // a session limited to the setup is replaced by a full one
  const disable = (e: FormEvent) => { e.preventDefault(); void run(async () => { await api.post('/auth/two-step/disable', { password, code }); setMode(null); setPassword(''); setCode(''); await load(); await reload(); }); };
  const renew = (e: FormEvent) => { e.preventDefault(); void run(async () => { setCodes((await api.post<{ recoveryCodes: string[] }>('/auth/two-step/recovery-codes', { code })).recoveryCodes); setMode(null); setCode(''); await load(); }); };

  return (
    <Card title={t('Two-step login')} className="stack">
      {error && <Alert>{error}</Alert>}
      {me?.twoStep.setupRequired && <Alert>{t('Your company requires two-step login. Set it up below to continue.')}</Alert>}
      {codes && (
        <div className="stack">
          <p style={{ margin: 0 }}><b>{t('Save your recovery codes.')}</b> {t('Each works once if you lose your phone. They are shown only now.')}</p>
          <pre className="ts-codes" aria-label={t('Recovery codes')}>{codes.join('\n')}</pre>
          <div className="row"><Button variant="secondary" onClick={() => void navigator.clipboard?.writeText(codes.join('\n'))}>{t('Copy')}</Button><Button busy={busy} onClick={() => void finishSetup()}>{t('I have saved them')}</Button></div>
        </div>
      )}
      {!codes && status && !status.enabled && !setup && (
        <>
          <p className="hint" style={{ margin: 0 }}>{t('Off. With it on, you sign in with your password and then a six-digit code from an authenticator app on your phone. A stolen password alone is then not enough.')}</p>
          <div className="row"><Button busy={busy} onClick={() => void start()}>{t('Set up two-step login')}</Button></div>
        </>
      )}
      {!codes && setup && (
        <form className="stack" onSubmit={confirm} noValidate style={{ maxWidth: 520 }}>
          <p style={{ margin: 0 }}>{t('1. In your authenticator app (Google Authenticator, Microsoft Authenticator, Authy…) scan this code, or add an account by entering the key below, with time-based codes.')}</p>
          <QrImage text={setup.uri} label={t('QR code for the two-step setup')} />
          <pre className="ts-codes" aria-label={t('Setup key')}>{grouped(setup.secret)}</pre>
          <p className="hint" style={{ margin: 0 }}>{t('On a phone,')} <a href={setup.uri}>{t('this link')}</a> {t('opens the app with the key filled in.')}</p>
          <p style={{ margin: 0 }}>{t('2. Type the six-digit code the app now shows.')}</p>
          <TextField label={t('Code from the app')} value={code} inputMode="numeric" autoComplete="one-time-code" maxLength={6} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          <div className="row"><Button busy={busy} disabled={code.length !== 6}>{t('Turn on')}</Button><Button type="button" variant="secondary" onClick={() => setSetup(null)}>{t('Cancel')}</Button></div>
        </form>
      )}
      {!codes && status?.enabled && (
        <>
          <p style={{ margin: 0 }}><b>{t('On.')}</b> <span className="hint">{status.recoveryCodesLeft}{' '}{t('recovery code')}{plural(status.recoveryCodesLeft)}{' '}{t('left.')}</span></p>
          {mode === null && <div className="row"><Button variant="secondary" onClick={() => setMode('renew')}>{t('New recovery codes')}</Button><Button variant="secondary" onClick={() => setMode('off')}>{t('Turn off')}</Button></div>}
          {mode === 'renew' && (
            <form className="stack" onSubmit={renew} noValidate style={{ maxWidth: 420 }}>
              <TextField label={t('Code from the app')} value={code} inputMode="numeric" maxLength={6} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
              <div className="row"><Button busy={busy} disabled={code.length !== 6}>{t('Get new codes')}</Button><Button type="button" variant="secondary" onClick={() => { setMode(null); setCode(''); }}>{t('Cancel')}</Button></div>
            </form>
          )}
          {mode === 'off' && (
            <form className="stack" onSubmit={disable} noValidate style={{ maxWidth: 420 }}>
              <TextField label={t('Your password')} type="password" value={password} autoComplete="current-password" onChange={(e) => setPassword(e.target.value)} />
              <TextField label={t('Code from the app, or a recovery code')} value={code} maxLength={12} onChange={(e) => setCode(e.target.value)} />
              <div className="row"><Button variant="danger" busy={busy} disabled={!password || code.trim().length < 6}>{t('Turn off')}</Button><Button type="button" variant="secondary" onClick={() => { setMode(null); setPassword(''); setCode(''); }}>{t('Cancel')}</Button></div>
            </form>
          )}
        </>
      )}
    </Card>
  );
}
