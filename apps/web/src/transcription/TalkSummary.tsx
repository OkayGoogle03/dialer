import type { TalkMeasures } from '@dialer/shared-types';

const secs = (ms: number) => `${Math.round(ms / 1000)} s`;

/** Who spoke how much, long silences and talking over each other, in one line. */
export function talkText(m: TalkMeasures): string {
  const talk = m.agentTalkMs + m.customerTalkMs;
  const agent = talk ? Math.round((m.agentTalkMs / talk) * 100) : 0;
  const times = (n: number, ms: number) => (n ? `${n} (${secs(ms)})` : 'none');
  return `Agent ${agent}% · Customer ${talk ? 100 - agent : 0}% · Silences over 3 s: ${times(m.silenceCount, m.silenceMs)} · Talking over each other: ${times(m.overlapCount, m.overlapMs)}`;
}
