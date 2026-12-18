import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { BroadcastView } from '@dialer/shared-types';
import { api } from '../api/client';

/** The message a supervisor sent, across the top of an agent's screen until it expires. A message closed here stays closed. */
export function BroadcastBanner() {
  const [msg, setMsg] = useState<BroadcastView | null>(null);
  const [closed, setClosed] = useState<string | null>(null);

  useEffect(() => {
    let stop = false;
    const load = () => {
      if (document.hidden) return;
      api.get<BroadcastView | { id: null }>('/monitor/broadcast').then((b) => { if (!stop) setMsg('message' in b ? b : null); }).catch(() => undefined);
    };
    load();
    const t = setInterval(load, 30_000);
    document.addEventListener('visibilitychange', load);
    return () => { stop = true; clearInterval(t); document.removeEventListener('visibilitychange', load); };
  }, []);

  if (!msg || msg.id === closed) return null;
  return (
    <div className="broadcast" role="status">
      <span lang="mul">{msg.message}</span>
      <button type="button" aria-label="Close the message" onClick={() => setClosed(msg.id)}><X size={16} /></button>
    </div>
  );
}
