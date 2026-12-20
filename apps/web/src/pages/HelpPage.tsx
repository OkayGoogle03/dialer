import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Card, EmptyState, PageHeader, TextField } from '@dialer/ui';
import { useAuth } from '../auth/AuthContext';
import { helpFor } from '../help/help';
import { HelpGuide } from '../help/HelpGuide';
import { language, t } from '../i18n';

/** What each screen is for and how to use it, module by module. Only screens the person may open are listed. */
export function HelpPage() {
  const { can } = useAuth();
  const [q, setQ] = useState('');
  const modules = useMemo(() => helpFor(language, can, q), [can, q]);
  return (
    <div className="stack">
      <PageHeader title={t('Help')} />
      <HelpGuide />
      <Card className="stack">
        <TextField label={t('Search the help')} value={q} onChange={(e) => setQ(e.target.value)} />
        {modules.length === 0 && <EmptyState>{t('Nothing matches. Try fewer or other words.')}</EmptyState>}
      </Card>
      {modules.map((m) => (
        <Card key={m.id} title={m.name}>
          {m.screens.map((s) => (
            <details key={s.id} open={q.trim() !== ''}>
              <summary><b>{s.name}</b></summary>
              <p className="hint">{s.about}</p>
              <ul>{s.items.map((i) => <li key={i}>{i}</li>)}</ul>
              {s.to && <p><Link to={s.to}>{t('Open this screen')}</Link></p>}
            </details>
          ))}
        </Card>
      ))}
    </div>
  );
}
