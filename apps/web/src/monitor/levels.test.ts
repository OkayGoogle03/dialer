import { describe, expect, it } from 'vitest';
import { clock, DEFAULT_LIMITS, levelOf, loadLimits, saveLimits, secondsSince } from './levels';

describe('colour limits', () => {
  it('goes plain, amber, red as time in a state grows', () => {
    expect(levelOf('after_call_work', 60)).toBe('ok');
    expect(levelOf('after_call_work', 120)).toBe('warn');
    expect(levelOf('after_call_work', 299)).toBe('warn');
    expect(levelOf('after_call_work', 300)).toBe('alert');
    expect(levelOf('break', 1801)).toBe('alert');
  });
  it('never colours a state with no limit', () => {
    expect(levelOf('available', 99999)).toBe('ok');
    expect(levelOf('offline', 99999)).toBe('ok');
  });
  it('uses the limits it is given', () => {
    expect(levelOf('break', 60, { break: { warn: 30, alert: 90 } })).toBe('warn');
  });

  it('keeps what this person saved, and falls back on anything unreadable', () => {
    const box = new Map<string, string>();
    const storage = { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v) };
    expect(loadLimits(storage)).toEqual(DEFAULT_LIMITS);
    saveLimits({ ...DEFAULT_LIMITS, break: { warn: 600, alert: 1200 } }, storage);
    expect(loadLimits(storage).break).toEqual({ warn: 600, alert: 1200 });
    expect(loadLimits(storage).ringing).toEqual(DEFAULT_LIMITS.ringing);
    box.set('dialer.monitor.limits', JSON.stringify({ break: { warn: 900, alert: 100 }, ringing: { warn: 'x' } }));
    expect(loadLimits(storage)).toEqual(DEFAULT_LIMITS); // alert before warn, and not numbers: ignored
    box.set('dialer.monitor.limits', '{not json');
    expect(loadLimits(storage)).toEqual(DEFAULT_LIMITS);
    expect(loadLimits(null)).toEqual(DEFAULT_LIMITS);
  });

  it('shows time as minutes and seconds, or hours', () => {
    expect([0, 7, 67, 600, 3725, -5].map(clock)).toEqual(['0:00', '0:07', '1:07', '10:00', '1:02:05', '0:00']);
  });
  it('counts from the server\'s clock', () => {
    const now = Date.parse('2026-12-18T10:00:30Z');
    expect(secondsSince('2026-12-18T10:00:00Z', now)).toBe(30);
    expect(secondsSince('2026-12-18T10:00:00Z', now, -10_000)).toBe(20);
    expect(secondsSince('2026-12-18T11:00:00Z', now)).toBe(0);
  });
});
