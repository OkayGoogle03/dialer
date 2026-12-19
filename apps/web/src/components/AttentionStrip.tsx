import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { serverText } from '../i18n/serverText';
import { Link } from 'react-router-dom';
import { Alert, Button } from '@dialer/ui';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';

interface AlertItem { level: 'warning' | 'info'; text: string; link: string; noticeId?: string }

/** What needs a supervisor's attention now: an agent stuck in after-call work, failing calls, late chats, overdue callbacks. Nothing shows when all is well. */
export function AttentionStrip() {
  const { can } = useAuth();
  const allowed = can('calls:monitor');
  const [items, setItems] = useState<AlertItem[]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!allowed) return;
    const load = () => { if (!document.hidden) api.get<AlertItem[]>('/alerts').then(setItems).catch(() => undefined); };
    load();
    const t = setInterval(load, 30_000);
    document.addEventListener('visibilitychange', load);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', load); };
  }, [allowed, tick]);
  if (!allowed || items.length === 0) return null;
  return (
    <section aria-label={t('Needs attention')} className="stack" style={{ marginBottom: 12 }}>
      {items.map((a, i) => <Alert key={i} tone={a.level === 'info' ? 'success' : undefined}>{serverText(a.text)} <Link to={a.link}>{t('Open')}</Link>{a.noticeId && <> <Button size="small" variant="secondary" onClick={() => void api.post(`/alerts/notices/${a.noticeId}/resolve`).then(() => setTick((n) => n + 1))}>{t('Done')}</Button></>}</Alert>)}
    </section>
  );
}
