import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, DataTable, PageHeader } from '@dialer/ui';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { Page, TenantSummary } from '../api/client';
import { errText } from '../components/kit';
import { t as tr } from '../i18n';

/** Home screen of the platform super admin: how the SaaS itself is doing (client companies, not calls). */
export function PlatformOverviewPage() {
  const [tenants, setTenants] = useState<TenantSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.get<Page<TenantSummary>>('/platform/tenants?limit=200').then((p) => setTenants(p.items)).catch((e) => setError(errText(e, 'Failed to load tenants')));
  }, []);

  const clients = (tenants ?? []).filter((t) => !t.isPlatform);
  const count = (s: string) => clients.filter((t) => t.status === s).length;
  const plans = new Map<string, number>();
  for (const t of clients) plans.set(t.planKey ?? 'none', (plans.get(t.planKey ?? 'none') ?? 0) + 1);

  return (
    <>
      <PageHeader title={tr('Platform overview')} actions={<Link to="/platform/tenants"><Button>{tr('Manage tenants')}</Button></Link>} />
      {error && <Alert>{error}</Alert>}
      <p className="hint" style={{ marginTop: 0 }}>{tr('You are signed in as a platform super admin. You manage client companies; you do not see their calls, contacts or recordings.')}</p>
      <div className="stats" style={{ marginBottom: 24 }}>
        <Stat label={tr('Client companies')} value={tenants ? clients.length : '…'} />
        <Stat label={tr('Active')} value={tenants ? count('active') : '…'} tone="ok" />
        <Stat label={tr('Suspended')} value={tenants ? count('suspended') : '…'} tone={count('suspended') ? 'off' : undefined} />
        <Stat label={tr('Users across clients')} value={tenants ? clients.reduce((n, t) => n + t.userCount, 0) : '…'} />
      </div>
      <Card title={tr('Plans')} className="stack">
        {tenants && plans.size === 0 ? <p className="hint">{tr('No client companies yet. Create the first one under Tenants.')}</p> : (
          <div className="row">{[...plans].map(([p, n]) => <Badge key={p}>{p}: {n}</Badge>)}</div>
        )}
      </Card>
      <Card title={tr('Newest companies')} className="stack">
        <DataTable paging={false} rows={tenants ? clients.slice(0, 5) : null} rowKey={(t) => t.id} empty={tr('Nothing here yet.')}
          columns={[
            { key: 'n', header: tr('Company'), render: (t) => <><strong>{t.name}</strong><div className="hint">{t.slug}</div></> },
            { key: 'p', header: tr('Plan'), render: (t) => t.planKey ?? '—' },
            { key: 'u', header: tr('Users'), render: (t) => t.userCount },
            { key: 's', header: tr('Status'), render: (t) => <Badge tone={t.status === 'active' ? 'ok' : 'off'}>{t.status}</Badge> },
            { key: 'c', header: tr('Created'), render: (t) => new Date(t.createdAt).toLocaleDateString() },
          ]} />
      </Card>
    </>
  );
}

function Stat({ label, value, tone }: { label: string; value: number | string; tone?: 'ok' | 'off' }) {
  return <div className={`stat${tone ? ` ${tone}` : ''}`}><div className="stat-value">{value}</div><div className="hint">{label}</div></div>;
}
