import { useEffect, useState } from 'react';
import { t as tr } from '../i18n';
import { clock, levelOf, loadLimits, secondsSince, STATE_LABEL } from '../monitor/levels';
import { useOverview } from '../monitor/useOverview';

const clockOfDay = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * The floor on a big screen: large figures, every agent with their state and time in it, the day's outcomes and the running campaigns,
 * and any message sent to agents across the top. It has no menus. It needs no clicks, so it can stay open on a TV.
 */
export function WallboardPage() {
  const { data, error, skew, now } = useOverview(8000);
  const [limits] = useState(loadLimits);
  const [full, setFull] = useState(!!document.fullscreenElement);
  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  useEffect(() => { document.title = 'Wallboard'; }, []);

  const t = data?.totals;
  const tiles: [string, string | number, string?][] = [
    ['Agents working', data?.agents.length ?? '…'],
    ['Available', data?.byState.available ?? (data ? 0 : '…'), 'ok'],
    ['On calls', t?.activeCalls ?? '…'],
    ['Calls today', t?.callsToday ?? '…'],
    ['Answered', t?.answeredToday ?? '…'],
    ['Missed inbound', t?.missedToday ?? '…', t && t.missedToday > 0 ? 'alert' : undefined],
    ['Average talk', t ? clock(t.avgTalkSeconds) : '…'],
  ];

  return (
    <div className="wall">
      <header className="wall-head">
        <h1>{data ? tr('Contact centre') : tr('Loading…')}</h1>
        <span className="wall-clock">{clockOfDay(now)}</span>
        <button type="button" className="wall-full" onClick={() => (full ? document.exitFullscreen() : document.documentElement.requestFullscreen())}>{full ? tr('Exit full screen') : tr('Full screen')}</button>
      </header>
      {error && <div className="wall-msg alert" role="alert">{error}</div>}
      {data?.broadcast && <div className="wall-msg" role="status" lang="mul">{data.broadcast.message}</div>}
      <div className="wall-tiles">
        {tiles.map(([label, value, tone]) => <div key={label} className={`wall-tile${tone ? ` ${tone}` : ''}`}><span>{tr(label)}</span><b>{value}</b></div>)}
      </div>
      <div className="wall-body">
        <section aria-label={tr('Agents')}>
          <h2>{tr('Agents')}</h2>
          {data && data.agents.length === 0 && <p className="wall-none">{tr('Nobody is logged in.')}</p>}
          <div className="wall-agents">
            {data?.agents.map((a) => {
              const s = secondsSince(a.since, now, skew);
              const lvl = levelOf(a.state, s, limits);
              return (
                <div key={a.userId} className={`wall-agent lvl-${lvl}`}>
                  <b>{a.displayName}</b>
                  <span>{STATE_LABEL[a.state] ?? a.state}</span>
                  <time>{clock(s)}</time>
                  <small>{tr('{callsToday} calls', { callsToday: a.callsToday })}</small>
                </div>
              );
            })}
          </div>
        </section>
        <aside>
          <section aria-label={tr('Call outcomes today')}>
            <h2>{tr('Outcomes today')}</h2>
            {data && data.outcomes.length === 0 ? <p className="wall-none">{tr('None yet.')}</p> : (
              <ul>{data?.outcomes.slice(0, 8).map((o) => <li key={o.name}><span>{o.name}</span><b>{o.count}</b></li>)}</ul>
            )}
          </section>
          <section aria-label={tr('Campaigns')}>
            <h2>{tr('Campaigns')}</h2>
            {data && data.campaigns.length === 0 ? <p className="wall-none">{tr('None running.')}</p> : (
              <ul>{data?.campaigns.map((c) => <li key={c.id}><span>{c.name}</span><b>{c.callable}</b></li>)}</ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
