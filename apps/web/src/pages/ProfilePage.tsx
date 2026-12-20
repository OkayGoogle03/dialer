import { Card, PageHeader } from '@dialer/ui';
import { useAuth } from '../auth/AuthContext';
import { TwoStepCard } from './TwoStepCard';
import { PasswordCard } from './PasswordCard';
import { SessionsCard } from './SessionsCard';
import { t, language, languageNames, rememberLanguage, Language } from '../i18n';
import { plural } from '../i18n';
import { usePreferences } from '../preferences/PreferencesContext';

/** "tenant_admin" as "Tenant admin". */
const words = (key: string) => key.replace(/[_:]/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** The signed-in person: who they are, which company, what they may do. Read only. */
export function ProfilePage() {
  const { me } = useAuth();
  const { save } = usePreferences();
  if (!me) return null;
  const rows: [string, string][] = [
    [t('Name'), me.user.displayName],
    [t('Email'), me.user.email],
    [t('Status'), words(me.user.status)],
    ...(me.isPlatformAdmin ? [[t('Account'), t('Platform administrator')] as [string, string]] : [[t('Company'), me.tenant.name] as [string, string], [t('Company ID'), me.tenant.slug] as [string, string]]),
    [t('Roles'), me.roles.length ? me.roles.map(words).join(', ') : 'None'],
  ];
  return (
    <>
      <PageHeader title={t('My profile')} />
      {!me.isPlatformAdmin && (
        <Card title={t('Language')} className="stack">
          <div className="field">
            <label htmlFor="lang">{t('Screen language')}</label>
            <select id="lang" value={language} onChange={(e) => { const l = e.target.value as Language; void save({ language: l }).catch(() => undefined).then(() => rememberLanguage(l)); }}>
              {(Object.keys(languageNames) as Language[]).map((l) => <option key={l} value={l}>{languageNames[l]}</option>)}
            </select>
            <span className="hint">{t('Hindi text is a first translation and not yet checked by a native speaker. Screens without a translation stay in English.')}</span>
          </div>
        </Card>
      )}
      <Card title={me.user.displayName} className="stack">
        <dl className="call-details">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd lang="mul">{v}</dd></div>)}</dl>
      </Card>
      <PasswordCard />
      <TwoStepCard />
      <SessionsCard />
      <Card title={t('What you can do')} className="stack">
        <p className="hint" style={{ margin: 0 }}>{me.permissions.length}{' '}{t('permission')}{plural(me.permissions.length)}{' '}{t('come with your roles. An administrator changes roles under Administration, Roles.')}</p>
        <details>
          <summary>{t('Show them')}</summary>
          <ul className="mon-list">{[...me.permissions].sort().map((p) => <li key={p}><span>{words(p)}</span><span className="hint">{p}</span></li>)}</ul>
        </details>
      </Card>
    </>
  );
}
