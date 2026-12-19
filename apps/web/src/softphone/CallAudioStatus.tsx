import { Alert, Button } from '@dialer/ui';
import type { Softphone } from './SoftphoneContext';
import { t } from '../i18n';

/** What the agent needs to know about the voice during a call: held-back sound, and whether it is getting through. */
export function CallAudioStatus({ sp }: { sp: Softphone }) {
  const { soundBlocked, health, relayed, enableSound } = sp.voice;
  if (sp.call.state === 'idle') return null;
  return (
    <>
      {soundBlocked && (
        <Alert>{t('The browser is holding the sound back.')}{' '}
          <Button type="button" size="small" onClick={enableSound}>{t('Tap to hear')}</Button>
        </Alert>
      )}
      {health && (
        <p className={`call-health ${health.level}`} role="status">
          {health.text}{health.level === 'good' && relayed !== null ? (relayed ? t(' (through the voice relay)') : t(' (direct)')) : ''}
        </p>
      )}
    </>
  );
}
