import { canSetManually } from './agent-state';
import { localHhmm } from './agent';

describe('agent state changes by hand', () => {
  it('lets an agent log in, take a break, come back and log out', () => {
    expect(canSetManually('logged_out', 'available')).toBe(true);
    expect(canSetManually('available', 'break')).toBe(true);
    expect(canSetManually('break', 'available')).toBe(true);
    expect(canSetManually('after_call_work', 'available')).toBe(true);
    expect(canSetManually('after_call_work', 'break')).toBe(true);
    expect(canSetManually('available', 'logged_out')).toBe(true);
    expect(canSetManually('break', 'logged_out')).toBe(true);
  });

  it('never lets an agent set or leave a call state', () => {
    for (const to of ['ringing', 'in_call', 'after_call_work'] as const) expect(canSetManually('available', to)).toBe(false);
    for (const from of ['ringing', 'in_call'] as const) for (const to of ['available', 'break', 'logged_out', 'offline'] as const) expect(canSetManually(from, to)).toBe(false);
  });

  it('does not go straight from logged out to a break', () => {
    expect(canSetManually('logged_out', 'break')).toBe(false);
  });
});

describe('campaign clock', () => {
  it('reads calling hours in India time', () => {
    expect(localHhmm(Date.UTC(2026, 0, 1, 0, 0, 0))).toBe('05:30');
    expect(localHhmm(Date.UTC(2026, 0, 1, 18, 30, 0))).toBe('00:00');
  });
});
