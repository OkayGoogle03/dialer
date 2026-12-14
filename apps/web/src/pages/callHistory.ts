import type { FlaggedPhrase } from '@dialer/shared-types';

/* What the Call History list and the page of one call share. */
export type Result = 'answered' | 'missed' | 'rejected' | 'no_answer' | 'not_connected' | 'in_progress' | 'unknown';
export interface HistoryCall {
  id: string; direction: 'received' | 'dialled'; status: string; startedAt: string; answeredAt: string | null; endedAt: string | null;
  ringSeconds: number | null; talkSeconds: number | null; totalSeconds: number | null;
  otherNumber: string | null; otherName: string | null; myExtension: string | null; entered: string | null; prefix: string | null; processName: string | null; fromCallList: boolean;
  callServerName: string | null; agentName: string | null; agentEmail: string | null; result: Result; note: string | null; hangupCause: string | null;
  /** alert phrases used during the call */
  alerts: FlaggedPhrase[];
}
export const RESULT: Record<Result, { label: string; tone?: 'ok' | 'off' }> = {
  answered: { label: 'Answered', tone: 'ok' }, missed: { label: 'Missed', tone: 'off' }, rejected: { label: 'Rejected', tone: 'off' },
  no_answer: { label: 'Not answered' }, not_connected: { label: 'Not connected', tone: 'off' }, in_progress: { label: 'In progress' }, unknown: { label: 'No final result' },
};
export const when = (v: string | null) => (v ? new Date(v).toLocaleString() : '—');
export const span = (s: number | null) => (s === null ? '—' : s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`);
