import { Card, PageHeader } from '@dialer/ui';
import { useAuth } from '../auth/AuthContext';
import { TwoStepCard } from './TwoStepCard';
import { PasswordCard } from './PasswordCard';
import { SessionsCard } from './SessionsCard';

/** "tenant_admin" as "Tenant admin". */
const words = (key: string) => key.replace(/[_:]/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** The signed-in person: who they are, which company, what they may do. Read only. */
export function ProfilePage() {
  const { me } = useAuth();
  if (!me) return null;
  const rows: [string, string][] = [
    ['Name', me.user.displayName],
    ['Email', me.user.email],
    ['Status', words(me.user.status)],
    ...(me.isPlatformAdmin ? [['Account', 'Platform administrator'] as [string, string]] : [['Company', me.tenant.name] as [string, string], ['Company ID', me.tenant.slug] as [string, string]]),
    ['Roles', me.roles.length ? me.roles.map(words).join(', ') : 'None'],
  ];
  return (
    <>
      <PageHeader title="My profile" />
      <Card title={me.user.displayName} className="stack">
        <dl className="call-details">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd lang="mul">{v}</dd></div>)}</dl>
      </Card>
      <PasswordCard />
      <TwoStepCard />
      <SessionsCard />
      <Card title="What you can do" className="stack">
        <p className="hint" style={{ margin: 0 }}>{me.permissions.length} permission{me.permissions.length === 1 ? '' : 's'} come with your roles. An administrator changes roles under Administration, Roles.</p>
        <details>
          <summary>Show them</summary>
          <ul className="mon-list">{[...me.permissions].sort().map((p) => <li key={p}><span>{words(p)}</span><span className="hint">{p}</span></li>)}</ul>
        </details>
      </Card>
    </>
  );
}
