import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert } from '@dialer/ui';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { useOptionalSoftphone } from '../softphone/SoftphoneContext';
import { t } from '../i18n';
import { plural } from '../i18n';

const KEY = 'dialer.lastActive';
export const IDLE_FLAG = 'dialer.signedOutIdle';
const EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;
const WARN_MS = 60_000;
/** while someone works, the session is renewed this often, so the server never ends a session that is in use */
const RENEW_MS = 5 * 60_000;

const lastActive = () => Number(localStorage.getItem(KEY) ?? 0) || Date.now();

/**
 * A company that signs people out after some minutes without activity. Activity in any tab of the app counts (it is shared through
 * localStorage), and so does being on a call. A minute before, a warning; then sign out and the sign-in page says why.
 */
export function IdleGuard() {
  const { me, logout } = useAuth();
  const sp = useOptionalSoftphone();
  const navigate = useNavigate();
  const minutes = me?.idleMinutes ?? 0;
  const [left, setLeft] = useState<number | null>(null);
  const onCall = useRef(false);
  onCall.current = !!sp && sp.call.state !== 'idle';

  useEffect(() => {
    if (!minutes) return;
    let lastWrite = 0;
    const touch = () => { const now = Date.now(); if (now - lastWrite > 5_000) { lastWrite = now; localStorage.setItem(KEY, String(now)); } };
    localStorage.setItem(KEY, String(Date.now()));
    for (const e of EVENTS) window.addEventListener(e, touch, { passive: true });
    const limit = minutes * 60_000;
    const timer = setInterval(() => {
      if (onCall.current) touch();
      const idle = Date.now() - lastActive();
      if (idle >= limit) {
        clearInterval(timer);
        // the sign-in page says why (the app moves there by itself once signed out)
        sessionStorage.setItem(IDLE_FLAG, '1');
        void logout().then(() => navigate('/login', { replace: true }));
        return;
      }
      setLeft(limit - idle <= WARN_MS ? Math.ceil((limit - idle) / 1000) : null);
      // someone is working: keep the session fresh on the server too
      if (idle < 60_000 && Date.now() - api.lastRenewedAt > RENEW_MS) void api.refresh();
    }, 1_000);
    return () => { clearInterval(timer); for (const e of EVENTS) window.removeEventListener(e, touch); };
  }, [minutes, logout, navigate]);

  if (left === null) return null;
  return (
    <div className="idle-warning" role="alert">
      <Alert>{t('You will be signed out in')}{' '}{left}{' '}{t('second')}{plural(left)}{' '}{t('because nothing has happened for a while. Move the mouse or press a key to stay signed in.')}</Alert>
    </div>
  );
}
