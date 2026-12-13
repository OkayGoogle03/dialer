import { useCallback, useEffect, useRef, useState } from 'react';
import type { TranscriptionGrant, TranscriptionStatus } from '@dialer/shared-types';
import { api, ApiError } from '../api/client';
import { errText } from '../components/kit';
import type { Softphone } from '../softphone/SoftphoneContext';
import { Capture, captureBrowser, captureNative } from './capture';
import { addHeard, hasSound, Line, maySend, quietSpeakers, Speaker } from './core';
import { SpeakerStream, StreamState } from './stream';

export type Phase = 'off' | 'starting' | 'live' | 'paused' | 'unavailable' | 'ended' | 'refused';

/**
 * Live transcription of the current call, for the whole app (it carries on when the agent changes screens).
 * Nothing here may affect the call: every failure ends as a message in the panel.
 */
export function useTranscription(sp: Softphone) {
  const [enabled, setEnabled] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [phase, setPhase] = useState<Phase>('off');
  const [problem, setProblem] = useState<string | null>(null);
  const [quiet, setQuiet] = useState<Speaker[]>([]);
  const [alerts, setAlerts] = useState<string[]>([]);
  const callRef = useRef(sp.call);
  callRef.current = sp.call;
  const stopRef = useRef<(() => void) | null>(null);
  const refused = useRef<string | null>(null);
  const shown = useRef(0); // which call's words may be written on screen

  // asked when signed in, and again as a call starts if the answer was no or never came (a phone that was offline or asleep at that moment).
  // The server checks again for every token.
  const calling = sp.call.state !== 'idle';
  useEffect(() => {
    if (enabled) return;
    api.get<TranscriptionStatus>('/transcription/status').then((s) => setEnabled(s.enabled && s.ready)).catch(() => undefined);
  }, [calling]); // eslint-disable-line react-hooks/exhaustive-deps

  const callId = sp.call.state === 'in_call' ? sp.call.recordId ?? null : null;
  const media = sp.media;

  useEffect(() => {
    if (!enabled || !callId || refused.current === callId) return;
    let over = false;
    const mine = ++shown.current;
    let capture: Capture | null = null;
    let seq = 0;
    const states: Record<Speaker, StreamState> = { agent: 'connecting', customer: 'connecting' };
    const startedAt = callRef.current.startedAt ?? Date.now();
    let heardLines: Line[] = [];
    const saved = new Set<string>();
    let saving = false;
    // finished sentences go to Call History every few seconds; at the end, everything that is left
    const save = async (everything: boolean) => {
      if (saving || refused.current === callId) return;
      const due = heardLines.filter((l) => l.final && (everything || !l.open) && !saved.has(l.key)).slice(0, 100);
      if (!due.length) return;
      saving = true;
      try {
        const done = await api.post<{ alerts?: string[] }>(`/transcription/calls/${callId}/lines`, { lines: due.map((l) => ({ speaker: l.speaker, sequence: l.seq, startMs: Math.max(0, Math.round(l.startMs)), endMs: Math.max(0, Math.round(l.endMs)), text: l.text.slice(0, 2000) })) });
        due.forEach((l) => saved.add(l.key));
        const found = done.alerts ?? [];
        if (found.length && mine === shown.current) setAlerts((a) => [...new Set([...a, ...found])]);
      } catch { /* tried again at the next turn; repeats add nothing on the server */ } finally { saving = false; }
    };
    const saver = setInterval(() => void save(false), 4000);
    setLines([]); setProblem(null); setPhase('starting'); setQuiet([]); setAlerts([]);
    // the last moment each side was heard; time when its audio is not sent (muted, hold, not yet connected) does not count
    const heardAt: Record<Speaker, number> = { agent: Date.now(), customer: Date.now() };
    const watch = setInterval(() => {
      if (over) return;
      const now = Date.now();
      for (const s of ['agent', 'customer'] as const) if (!capture || states[s] !== 'live' || !maySend(s, callRef.current)) heardAt[s] = now;
      const next = quietSpeakers(heardAt, now);
      setQuiet((q) => (q.join() === next.join() ? q : next));
    }, 1000);

    const show = () => {
      if (over) return;
      const all = Object.values(states);
      if (all.every((s) => s === 'failed')) { setPhase('unavailable'); setProblem('The speech-to-text service cannot be reached.'); }
      else if (all.some((s) => s === 'live')) setPhase('live');
      else setPhase('starting');
    };

    // one token opens both streams; a reconnect asks again. "Not answered yet" can happen for a moment after the call connects.
    let pending: Promise<TranscriptionGrant> | null = null;
    const grant = () => {
      pending ??= (async () => {
        for (let attempt = 0; ; attempt++) {
          try { return await api.post<TranscriptionGrant>('/transcription/token', { callId, sampleRate: capture!.sampleRate }); } catch (e) {
            if (!(e instanceof ApiError) || e.status !== 409 || attempt >= 5 || over) {
              if (!over && e instanceof ApiError && e.status < 500) { setProblem(errText(e, 'Transcription is not available')); setPhase('unavailable'); stop(); }
              else if (!over) setProblem(errText(e, 'Transcription is not available'));
              throw e;
            }
            await new Promise((r) => setTimeout(r, 1000));
          }
        }
      })().finally(() => { setTimeout(() => { pending = null; }, 1500); });
      return pending;
    };

    const streams = (['agent', 'customer'] as const).map((speaker) => new SpeakerStream(speaker, grant, {
      // also after the call has ended: the service sends the last words a moment later
      heard: (who, h) => {
        heardLines = addHeard(heardLines, who, h, ++seq);
        if (mine === shown.current) setLines(heardLines);
      },
      state: (who, s) => { states[who] = s; show(); },
    }));
    const byName = { agent: streams[0], customer: streams[1] };

    function stop() {
      if (over) return;
      over = true;
      clearInterval(watch);
      clearInterval(saver);
      // the last words arrive a moment after the call ends
      setTimeout(() => void save(true), 2500);
      setTimeout(() => void save(true), 7000);
      capture?.stop();
      streams.forEach((s) => s.finish());
    }
    stopRef.current = stop;

    const onAudio = (speaker: Speaker, pcm: Int16Array, ms: number) => {
      if (over || !maySend(speaker, callRef.current)) return;
      if (hasSound(pcm)) heardAt[speaker] = Date.now();
      byName[speaker].send(pcm, Math.max(0, Date.now() - startedAt - ms), ms);
    };

    (async () => {
      try {
        const m = media();
        if (!m) throw new Error('the call audio is not available');
        const c = m.kind === 'native' ? captureNative(m.session, onAudio) : await captureBrowser(m.pc, onAudio);
        if (over) { c.stop(); return; }
        capture = c;
        streams.forEach((s) => void s.open());
      } catch (e) {
        if (!over) { setPhase('unavailable'); setProblem(`Could not listen to the call: ${e instanceof Error ? e.message : 'unknown reason'}. The call is not affected.`); }
      }
    })();

    return () => { stop(); setPhase((p) => (p === 'live' || p === 'starting' || p === 'paused' ? 'ended' : p)); };
  }, [enabled, callId, media]);

  /** The customer said no: stop at once and write it down, so no later call to this number is transcribed. */
  const refuse = useCallback(async () => {
    const c = callRef.current;
    refused.current = c.recordId ?? null;
    if (c.recordId) api.delete(`/transcription/calls/${c.recordId}/lines`).catch(() => undefined);
    shown.current++; // nothing that is still on its way is shown
    stopRef.current?.();
    setPhase('refused'); setLines([]); setAlerts([]);
    try {
      await api.post('/consents', { phone: c.number, type: 'recording', status: 'withdrawn', source: 'Said no during the call' });
      setProblem(null);
    } catch {
      setProblem('Transcription stopped for this call, but the refusal could not be saved for this number (an internal extension has none).');
    }
  }, []);

  const paused = phase === 'live' && (sp.call.held || sp.call.muted);
  return { enabled, lines, phase: paused ? ('paused' as const) : phase, problem, quiet: phase === 'live' ? quiet : [], alerts, refuse };
}

export type Transcription = ReturnType<typeof useTranscription>;
