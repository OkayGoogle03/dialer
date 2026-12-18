import { FormEvent, useEffect, useState } from 'react';
import { Alert, Button, Card, PageHeader } from '@dialer/ui';
import { api } from '../api/client';
import { errText, Notice } from '../components/kit';

interface Settings { requireTwoStep: boolean; maskNumbers: boolean; autoScoreCalls: boolean }

const CHOICES: { key: keyof Settings; title: string; text: string }[] = [
  { key: 'requireTwoStep', title: 'Everyone signs in with a code from an authenticator app', text: 'After they enter their password, people also type the six-digit code from an app such as Google Authenticator or Microsoft Authenticator. Until a person has set it up on My profile, they can do nothing else. An administrator can remove a person\'s setup if their phone is lost.' },
  { key: 'maskNumbers', title: 'Hide customers\' phone numbers from agents', text: 'Agents see a number with its middle digits hidden (for example +919••••••210) in lists, history and the caller pop-up. Searching by number is switched off for them. Calls are still placed, and each time an agent calls a lead the number is fetched for that call only and written to the audit log. Supervisors and administrators see full numbers.' },
  { key: 'autoScoreCalls', title: 'Score calls as soon as they end', text: 'When a call that has a saved transcript ends, it is scored against the scorecard (Quality) without anyone pressing a button. Needs a scorecard.' },
];

/** A company's security choices. All are off until an administrator turns them on. */
export function SecuritySettingsPage() {
  const [s, setS] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => { api.get<Settings>('/security/settings').then(setS).catch((e) => setError(errText(e, 'Could not load the settings'))); }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!s) return;
    setBusy(true); setError(null); setSaved(false);
    try { setS(await api.put<Settings>('/security/settings', s)); setSaved(true); } catch (err) { setError(errText(err, 'Could not save')); } finally { setBusy(false); }
  }

  return (
    <>
      <PageHeader title="Security" />
      <Notice>These choices apply to everyone in your company. Each is off until you turn it on, and each change is written to the audit log.</Notice>
      {error && <Alert>{error}</Alert>}
      {saved && <Alert tone="success">Saved.</Alert>}
      {s && (
        <Card title="Your company's choices" className="stack">
          <form className="stack" onSubmit={save} style={{ maxWidth: 680 }}>
            {CHOICES.map((c) => (
              <div key={c.key}>
                <label className="choice"><input type="checkbox" checked={s[c.key]} onChange={(e) => { setS({ ...s, [c.key]: e.target.checked }); setSaved(false); }} /> <b>{c.title}</b></label>
                <p className="hint" style={{ margin: '2px 0 0 26px' }}>{c.text}</p>
              </div>
            ))}
            <div className="row"><Button busy={busy}>Save</Button></div>
          </form>
        </Card>
      )}
    </>
  );
}
