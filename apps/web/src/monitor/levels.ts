import type { AgentState } from '@dialer/shared-types';

/** How long an agent has been in a state decides its colour: plain, amber (look at it) or red (act on it). */
export type Level = 'ok' | 'warn' | 'alert';
export interface Limit { warn: number; alert: number }
export type Limits = Partial<Record<AgentState, Limit>>;

/** Seconds. A state not listed is never coloured. */
export const DEFAULT_LIMITS: Limits = {
  ringing: { warn: 30, alert: 60 },
  in_call: { warn: 1800, alert: 3600 },
  after_call_work: { warn: 120, alert: 300 },
  break: { warn: 900, alert: 1800 },
};

export const LIMITED_STATES = Object.keys(DEFAULT_LIMITS) as AgentState[];

export const STATE_LABEL: Record<string, string> = { logged_out: 'Logged out', available: 'Available', ringing: 'Ringing', in_call: 'In call', after_call_work: 'After-call work', break: 'On break', offline: 'Offline' };

export function levelOf(state: AgentState, seconds: number, limits: Limits = DEFAULT_LIMITS): Level {
  const l = limits[state];
  if (!l) return 'ok';
  return seconds >= l.alert ? 'alert' : seconds >= l.warn ? 'warn' : 'ok';
}

/** 4:07 or 1:02:09. */
export function clock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Seconds since a moment, by the server's clock: `skew` is how far the server is ahead of this device. */
export const secondsSince = (iso: string, nowMs: number, skew = 0) => Math.max(0, (nowMs + skew - Date.parse(iso)) / 1000);

const KEY = 'dialer.monitor.limits';
/** Limits this person set on this device. Anything unreadable gives the defaults. */
export function loadLimits(storage: Pick<Storage, 'getItem'> | null = browserStorage()): Limits {
  try {
    const raw = storage?.getItem(KEY);
    if (!raw) return DEFAULT_LIMITS;
    const saved = JSON.parse(raw) as Limits;
    const out: Limits = { ...DEFAULT_LIMITS };
    for (const s of LIMITED_STATES) {
      const l = saved[s];
      if (l && Number.isFinite(l.warn) && Number.isFinite(l.alert) && l.warn > 0 && l.alert >= l.warn) out[s] = { warn: l.warn, alert: l.alert };
    }
    return out;
  } catch { return DEFAULT_LIMITS; }
}
export function saveLimits(limits: Limits, storage: Pick<Storage, 'setItem'> | null = browserStorage()) {
  try { storage?.setItem(KEY, JSON.stringify(limits)); } catch { /* private window or blocked: the limits last until the page is closed */ }
}
function browserStorage(): Storage | null { try { return window.localStorage; } catch { return null; } }
