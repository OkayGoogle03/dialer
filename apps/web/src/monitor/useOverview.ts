import { useEffect, useState } from 'react';
import type { MonitorOverview } from '@dialer/shared-types';
import { api } from '../api/client';
import { errText } from '../components/kit';

/**
 * The floor, refreshed every few seconds while this page is the one being looked at. `skew` is how far the server's clock is ahead
 * of this device, so the timers agree with the server's. `now` ticks each second for the timers.
 */
export function useOverview(everyMs = 5000) {
  const [data, setData] = useState<MonitorOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [skew, setSkew] = useState(0);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    let stop = false;
    const load = () => {
      if (document.hidden) return;
      api.get<MonitorOverview>('/monitor/overview').then((o) => {
        if (stop) return;
        setData(o); setError(null); setSkew(Date.parse(o.now) - Date.now());
      }).catch((e) => { if (!stop) setError(errText(e, 'Could not load the floor')); });
    };
    load();
    const poll = setInterval(load, everyMs);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    document.addEventListener('visibilitychange', load);
    return () => { stop = true; clearInterval(poll); clearInterval(tick); document.removeEventListener('visibilitychange', load); };
  }, [everyMs]);

  return { data, error, skew, now };
}
