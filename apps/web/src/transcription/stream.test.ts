import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SpeakerStream } from './stream';

class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 0;
  binaryType = '';
  sent: (string | number)[] = [];
  onopen?: () => void;
  onclose?: () => void;
  onerror?: () => void;
  onmessage?: (e: { data: unknown }) => void;
  constructor(readonly url: string, readonly protocols: string[]) { FakeSocket.all.push(this); }
  send(d: string | ArrayBuffer) { this.sent.push(typeof d === 'string' ? d : d.byteLength); }
  open() { this.readyState = 1; this.onopen?.(); }
  drop() { this.readyState = 3; this.onclose?.(); }
  close() { this.drop(); }
}

const grant = () => Promise.resolve({ provider: 'deepgram', url: 'wss://example/listen', protocols: ['bearer', 't'], expiresIn: 60, sampleRate: 16000 });
const make = (g = grant) => {
  const states: string[] = [];
  const heard: unknown[] = [];
  const s = new SpeakerStream('agent', g, { heard: (_w, h) => heard.push(h), state: (_w, x) => states.push(x) }, FakeSocket as unknown as typeof WebSocket);
  return { s, states, heard };
};
const pcm = () => new Int16Array(1600);

describe('SpeakerStream', () => {
  beforeEach(() => { vi.useFakeTimers(); FakeSocket.all = []; });
  afterEach(() => vi.useRealTimers());

  it('opens with the token as sub-protocol and sends what was spoken while connecting', async () => {
    const { s, states } = make();
    await s.open();
    s.send(pcm(), 0, 100);
    expect(FakeSocket.all[0].protocols).toEqual(['bearer', 't']);
    FakeSocket.all[0].open();
    expect(FakeSocket.all[0].sent).toEqual([3200]);
    expect(states).toEqual(['connecting', 'live']);
  });

  it('keeps the connection open while nothing is sent', async () => {
    const { s } = make();
    await s.open();
    FakeSocket.all[0].open();
    await vi.advanceTimersByTimeAsync(9000);
    expect(FakeSocket.all[0].sent.filter((x) => x === '{"type":"KeepAlive"}').length).toBeGreaterThanOrEqual(2);
  });

  it('reconnects after a drop and reports call time, not stream time', async () => {
    const { s, heard } = make();
    await s.open();
    FakeSocket.all[0].open();
    s.send(pcm(), 0, 100);
    FakeSocket.all[0].drop();
    await vi.advanceTimersByTimeAsync(600);
    expect(FakeSocket.all).toHaveLength(2);
    FakeSocket.all[1].open();
    s.send(pcm(), 42_000, 100);
    FakeSocket.all[1].onmessage!({ data: JSON.stringify({ type: 'Results', start: 0, duration: 0.1, is_final: true, channel: { alternatives: [{ transcript: 'hi' }] } }) });
    expect(heard).toEqual([{ text: 'hi', final: true, startMs: 42_000, endMs: 42_100, sentenceEnd: false }]);
  });

  it('gives up after a few tries without ever throwing', async () => {
    const { s, states } = make(() => Promise.reject(new Error('no')));
    await s.open();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(states.at(-1)).toBe('failed');
    expect(() => s.send(pcm(), 0, 100)).not.toThrow();
    expect(FakeSocket.all).toHaveLength(0);
  });

  it('says goodbye when the call ends, and stays closed', async () => {
    const { s, states } = make();
    await s.open();
    FakeSocket.all[0].open();
    s.finish();
    expect(FakeSocket.all[0].sent).toContain('{"type":"CloseStream"}');
    await vi.advanceTimersByTimeAsync(20_000);
    s.send(pcm(), 0, 100);
    expect(FakeSocket.all).toHaveLength(1);
    expect(states.at(-1)).toBe('closed');
  });
});
