import { useAuth } from '../auth/AuthContext';

/** The same hiding the server does: +919876543210 becomes +919••••••210. A short number (an extension) is left alone. */
export function maskNumber(raw: string): string {
  const s = raw.replace(/\s+/g, '');
  if (s.length <= 6) return s;
  const head = s.startsWith('+') ? 4 : 2;
  return `${s.slice(0, head)}${'•'.repeat(s.length - head - 3)}${s.slice(-3)}`;
}

/** What to show for a number on a live call: as it is, or hidden when the company hides customers' numbers from this person. */
export function useShownNumber(): (raw: string) => string {
  const { me } = useAuth();
  return me?.maskNumbers ? maskNumber : (raw) => raw;
}
