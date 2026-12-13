/* Where the audio comes from. It only listens: the call's own tracks are never changed or stopped. */
import type { Speaker } from './core';

/** A piece of audio from one speaker: 16-bit mono PCM and how long it is. */
export type OnAudio = (speaker: Speaker, pcm: Int16Array, ms: number) => void;
export interface Capture { sampleRate: 8000 | 16000; stop(): void }

/** The browser engine: the microphone track being sent and the track being received, followed as they are replaced. */
export async function captureBrowser(pc: RTCPeerConnection, onAudio: OnAudio): Promise<Capture> {
  const ctx = new AudioContext();
  try {
    await ctx.audioWorklet.addModule('/pcm-worklet.js');
  } catch (e) {
    void ctx.close();
    throw e;
  }
  if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined);
  const silent = ctx.createGain();
  silent.gain.value = 0; // the graph has to reach the output to run, without being heard
  silent.connect(ctx.destination);

  const parts = (['agent', 'customer'] as const).map((speaker) => {
    const node = new AudioWorkletNode(ctx, 'pcm-16k');
    node.port.onmessage = (e) => { const pcm = new Int16Array(e.data as ArrayBuffer); onAudio(speaker, pcm, pcm.length / 16); };
    node.connect(silent);
    return { speaker, node, track: null as MediaStreamTrack | null, source: null as MediaStreamAudioSourceNode | null };
  });
  const trackOf = (s: Speaker) => (s === 'agent'
    ? pc.getSenders().find((x) => x.track?.kind === 'audio')?.track
    : pc.getReceivers().find((x) => x.track?.kind === 'audio')?.track) ?? null;
  // a changed microphone (replaceTrack) or a renegotiated connection gives a new track: listen to that one instead
  const follow = () => {
    for (const p of parts) {
      const t = trackOf(p.speaker);
      if (t === p.track) continue;
      p.source?.disconnect();
      p.source = null;
      p.track = t;
      if (t) { p.source = ctx.createMediaStreamSource(new MediaStream([t])); p.source.connect(p.node); }
    }
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
  };
  follow();
  const timer = setInterval(follow, 500);

  return {
    sampleRate: 16000,
    stop() {
      clearInterval(timer);
      for (const p of parts) { p.node.port.onmessage = null; p.source?.disconnect(); p.node.disconnect(); }
      silent.disconnect();
      void ctx.close();
    },
  };
}

/** The Windows app's engine already has both directions as 8 kHz PCM; it is collected into 100 ms pieces here. */
export function captureNative(session: { setTap(tap: ((speaker: Speaker, pcm: Int16Array) => void) | null): void }, onAudio: OnAudio): Capture {
  const held: Record<Speaker, number[]> = { agent: [], customer: [] };
  session.setTap((speaker, pcm) => {
    const q = held[speaker];
    for (let i = 0; i < pcm.length; i++) q.push(pcm[i]);
    while (q.length >= 800) { const piece = Int16Array.from(q.splice(0, 800)); onAudio(speaker, piece, 100); }
  });
  return { sampleRate: 8000, stop: () => session.setTap(null) };
}
