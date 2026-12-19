import { FormEvent, useEffect, useState } from 'react';
import { Alert, Button, Card, PageHeader, SelectField, TextField } from '@dialer/ui';
import { api } from '../api/client';
import { errText, Notice } from '../components/kit';
import { t } from '../i18n';

interface Settings {
  requireTwoStep: boolean; maskNumbers: boolean; autoScoreCalls: boolean;
  idleMinutes: number; ipAllowlist: string; passwordMinLength: number; passwordMaxAgeDays: number;
  /** the address this browser reaches the server from */
  yourAddress?: string | null;
}
type Choice = 'requireTwoStep' | 'maskNumbers' | 'autoScoreCalls';

const IDLE = [[0, 'Never'], [15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [120, '2 hours'], [240, '4 hours'], [480, '8 hours']] as const;
const AGE = [[0, t('Never')], [30, t('Every 30 days')], [60, t('Every 60 days')], [90, t('Every 90 days')], [180, t('Every 180 days')], [365, t('Once a year')]] as const;

const CHOICES: { key: Choice; title: string; text: string }[] = [
  { key: 'requireTwoStep', title: t('Everyone signs in with a code from an authenticator app'), text: t('After they enter their password, people also type the six-digit code from an app such as Google Authenticator or Microsoft Authenticator. Until a person has set it up on My profile, they can do nothing else. An administrator can remove a person\'s setup if their phone is lost.') },
  { key: 'maskNumbers', title: t('Hide customers\' phone numbers from agents'), text: t('Agents see a number with its middle digits hidden (for example +919••••••210) in lists, history and the caller pop-up. Searching by number is switched off for them. Calls are still placed, and each time an agent calls a lead the number is fetched for that call only and written to the audit log. Supervisors and administrators see full numbers.') },
  { key: 'autoScoreCalls', title: t('Score calls as soon as they end'), text: t('When a call that has a saved transcript ends, it is scored against the scorecard (Quality) without anyone pressing a button. Needs a scorecard.') },
];

/** A company's security choices. All are off until an administrator turns them on. */
export function SecuritySettingsPage() {
  const [s, setS] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => { api.get<Settings>('/security/settings').then(setS).catch((e) => setError(errText(e, 'Could not load the settings'))); }, []);

  const change = (part: Partial<Settings>) => { setS((x) => (x ? { ...x, ...part } : x)); setSaved(false); };

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!s) return;
    setBusy(true); setError(null); setSaved(false);
    const { requireTwoStep, maskNumbers, autoScoreCalls, idleMinutes, ipAllowlist, passwordMinLength, passwordMaxAgeDays } = s;
    try { setS(await api.put<Settings>('/security/settings', { requireTwoStep, maskNumbers, autoScoreCalls, idleMinutes, ipAllowlist, passwordMinLength, passwordMaxAgeDays })); setSaved(true); } catch (err) { setError(errText(err, 'Could not save')); } finally { setBusy(false); }
  }

  return (
    <>
      <PageHeader title={t('Security')} />
      <Notice>{t('These choices apply to everyone in your company. Each is off until you turn it on, and each change is written to the audit log.')}</Notice>
      {error && <Alert>{error}</Alert>}
      {saved && <Alert tone="success">{t('Saved.')}</Alert>}
      {s && (
        <Card title={t('Your company\'s choices')} className="stack">
          <form className="stack" onSubmit={save} style={{ maxWidth: 680 }}>
            {CHOICES.map((c) => (
              <div key={c.key}>
                <label className="choice"><input type="checkbox" checked={s[c.key]} onChange={(e) => change({ [c.key]: e.target.checked })} /> <b>{c.title}</b></label>
                <p className="hint" style={{ margin: '2px 0 0 26px' }}>{c.text}</p>
              </div>
            ))}

            <h3 style={{ margin: '12px 0 0' }}>{t('Signing in')}</h3>
            <div>
              <SelectField label={t('Sign people out after this long without activity')} value={String(s.idleMinutes)} options={IDLE.map(([v, l]) => ({ value: String(v), label: l }))}
                onChange={(e) => change({ idleMinutes: Number(e.target.value) })} />
              <p className="hint" style={{ margin: 0 }}>{t('No mouse, keyboard or touch in any tab of the app. People on a call are not signed out. A minute before, they see a warning. A browser that was closed or put to sleep cannot continue the session after the limit plus 15 minutes.')}</p>
            </div>
            <div className="field">
              <label htmlFor="sec-ips">{t('Allow sign-in only from these addresses')}</label>
              <textarea id="sec-ips" rows={4} value={s.ipAllowlist} placeholder={t('Empty: from anywhere. One address (203.0.113.7) or range (203.0.113.0/24) per line.')} onChange={(e) => change({ ipAllowlist: e.target.value })} />
              <span className="hint">{t('For an office with a fixed internet address. Sign-in, two-step codes, forgot password and keeping a session going are refused from other addresses; someone already signed in elsewhere is stopped within 15 minutes.')}{s.yourAddress ? <>{' '}{t('Your address now is')}{' '}<b>{s.yourAddress}</b>{!s.ipAllowlist.split(/[\s,;]+/).includes(s.yourAddress) && <> (<button type="button" className="linklike" onClick={() => change({ ipAllowlist: [s.ipAllowlist.trim(), s.yourAddress].filter(Boolean).join('\n') })}>{t('add it')}</button>)</>}{t('. It must be on the list, or you would lock yourself out.')}</> : null}
              </span>
            </div>
            <div>
              <TextField label={t('Shortest password allowed (characters)')} type="number" min={12} max={64} value={String(s.passwordMinLength)} onChange={(e) => change({ passwordMinLength: Number(e.target.value) })} />
              <p className="hint" style={{ margin: '-8px 0 0' }}>{t('12 to 64. Applies to every new password; existing ones keep working until they are changed.')}</p>
            </div>
            <div>
              <SelectField label={t('Ask for a new password')} value={String(s.passwordMaxAgeDays)} options={AGE.map(([v, l]) => ({ value: String(v), label: l }))}
                onChange={(e) => change({ passwordMaxAgeDays: Number(e.target.value) })} />
              <p className="hint" style={{ margin: 0 }}>{t('When a password is older, the person must choose a new one right after signing in before they can do anything else.')}</p>
            </div>
            <div className="row"><Button busy={busy}>{t('Save')}</Button></div>
          </form>
        </Card>
      )}
    </>
  );
}
