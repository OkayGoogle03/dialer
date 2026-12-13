import type { TranscriptionGrant } from '@dialer/shared-types';
import { Heard, parseResult, Speaker, StreamClock } from './core';

const KEEP_ALIVE_MS = 4000; // the provider closes a silent connection after about 12 s
const MAX_RETRIES = 5;
const MAX_WAITING = 50; // at most 5 s of audio is held while connecting; older audio is dropped, never the call

export type StreamState = 'connecting' | 'live' | 'failed' | 'closed';

export interface StreamHandlers {
  heard(speaker: Speaker, h: Heard): void;
  state(speaker: Speaker, s: StreamState): void;
}

/**
 * One speaker's audio to the speech-to-text service. It reconnects with a new token after a drop, keeps itself open while nothing
 * is being sent, and never throws into the call: the worst it does is report that it failed.
 */
export class SpeakerStream {
  private ws: WebSocket | null = null;
  private clock = new StreamClock();
  private waiting: { pcm: Int16Array; callMs: number; ms: number }[] = [];
  private lastSent = 0;
  private retries = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private done = false;

  constructor(readonly speaker: Speaker, private readonly grant: () => Promise<TranscriptionGrant>, private readonly on: StreamHandlers,
    private readonly Socket: typeof WebSocket = WebSocket) {}

  async open() {
    if (this.done) return;
    this.on.state(this.speaker, 'connecting');
    let g: TranscriptionGrant;
    try { g = await this.grant(); } catch { this.retry(); return; }
    if (this.done) return;
    let ws: WebSocket;
    try { ws = new this.Socket(g.url, g.protocols); } catch { this.retry(); return; }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    this.clock.reset();
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.retries = 0;
      this.on.state(this.speaker, 'live');
      this.lastSent = Date.now();
      const queued = this.waiting;
      this.waiting = [];
      for (const q of queued) this.write(q.pcm, q.callMs, q.ms);
      this.timer = setInterval(() => { if (Date.now() - this.lastSent >= KEEP_ALIVE_MS && ws.readyState === 1) { ws.send('{"type":"KeepAlive"}'); this.lastSent = Date.now(); } }, 1000);
    };
    ws.onmessage = (e) => {
      if (typeof e.data !== 'string') return;
      const h = parseResult(e.data);
      if (h) this.on.heard(this.speaker, { ...h, startMs: this.clock.toCall(h.startMs), endMs: this.clock.toCall(h.endMs) });
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.stopTimer();
      this.ws = null;
      if (!this.done) this.retry();
    };
    ws.onerror = () => undefined; // followed by close
  }

  /** `ms`: how long this piece of audio is; `callMs`: when in the call it started. */
  send(pcm: Int16Array, callMs: number, ms: number) {
    if (this.done) return;
    if (this.ws?.readyState === 1) this.write(pcm, callMs, ms);
    else {
      this.waiting.push({ pcm, callMs, ms });
      if (this.waiting.length > MAX_WAITING) this.waiting.shift();
    }
  }

  /** Lets the service finish the last words, then closes. */
  finish() {
    if (this.done) return;
    this.done = true;
    this.stopTimer();
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.waiting = [];
    const ws = this.ws;
    if (ws?.readyState === 1) {
      try { ws.send('{"type":"CloseStream"}'); } catch { /* already closing */ }
      setTimeout(() => { try { ws.close(); } catch { /* closed */ } }, 2000);
    } else { try { ws?.close(); } catch { /* not open */ } }
    this.on.state(this.speaker, 'closed');
  }

  private write(pcm: Int16Array, callMs: number, ms: number) {
    try { this.ws!.send(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength) as ArrayBuffer); } catch { return; }
    this.clock.add(callMs, ms);
    this.lastSent = Date.now();
  }

  private retry() {
    if (this.done) return;
    if (this.retries >= MAX_RETRIES) { this.done = true; this.waiting = []; this.on.state(this.speaker, 'failed'); return; }
    const wait = Math.min(8000, 500 * 2 ** this.retries++);
    this.on.state(this.speaker, 'connecting');
    this.retryTimer = setTimeout(() => void this.open(), wait);
  }

  private stopTimer() { if (this.timer) clearInterval(this.timer); this.timer = null; }
}
