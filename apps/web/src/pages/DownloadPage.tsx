import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { Alert, Button, Card, PageHeader } from '@dialer/ui';
import { api } from '../api/client';
import { errText, Notice } from '../components/kit';

/** Windows desktop app download. The installer's URL is an admin setting (DESKTOP_DOWNLOAD_URL). */
export function DownloadPage() {
  const [info, setInfo] = useState<{ available: boolean; url: string | null; version: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api.get<{ available: boolean; url: string | null; version: string | null }>('/app/desktop').then(setInfo).catch((e) => setError(errText(e, 'Failed to load'))); }, []);
  return (
    <>
      <PageHeader title={t('Desktop App')} />
      <Notice>{t('For UDP or TCP call servers, call from inside the Windows app\'s own window; a normal browser cannot use them. On first start enter this site\'s address; then sign in as usual. Closing the app\'s window keeps it running next to the clock so calls still arrive; choose Quit there to stop it.')}</Notice>
      {error && <Alert>{error}</Alert>}
      <Card title={t('Windows (64-bit)')} className="stack">
        {info?.available && info.url ? (
          <div><a href={info.url} rel="noopener noreferrer"><Button>{t('Download for Windows')}{info.version ? ` (v${info.version})` : ''}</Button></a></div>
        ) : info ? (
          <p className="hint" style={{ margin: 0 }}>{t('The installer has not been published yet. Ask your administrator to set')} <code>DESKTOP_DOWNLOAD_URL</code> {t('to the hosted installer.')}</p>
        ) : null}
        <p className="hint" style={{ margin: 0 }}>{t('The installer is not code-signed, so Windows SmartScreen may ask you to confirm (More info → Run anyway). The app\'s UDP/TCP calling is not encrypted.')}</p>
      </Card>
    </>
  );
}
