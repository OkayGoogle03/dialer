import { agentsForHour, agentsForQueue } from './staffing';

const rules = { callSeconds: 180, chatSeconds: 360, chatsPerAgent: 3, targetSeconds: 20, targetPercent: 80, shrinkagePercent: 0 };

describe('agents needed', () => {
  it('matches the standard Erlang C example: 100 calls of 3 minutes an hour need 8 agents for 80% in 20 seconds', () => {
    expect(agentsForQueue(5, 180, 20, 80)).toBe(8);
  });

  it('needs nobody for nothing, and more people for a stricter target', () => {
    expect(agentsForQueue(0, 180, 20, 80)).toBe(0);
    expect(agentsForQueue(5, 180, 5, 95)).toBeGreaterThan(agentsForQueue(5, 180, 60, 50));
  });

  it('adds outgoing work at 85% busy and raises the total for time away', () => {
    // 17 calls of 3 minutes are 0.85 hours of work: one agent, two with 30% away
    expect(agentsForHour({ inbound: 0, outbound: 17, chats: 0 }, rules)).toBe(1);
    expect(agentsForHour({ inbound: 0, outbound: 17, chats: 0 }, { ...rules, shrinkagePercent: 30 })).toBe(2);
    expect(agentsForHour({ inbound: 0, outbound: 0, chats: 0 }, rules)).toBe(0);
  });

  it('counts several chats at once for one agent', () => {
    expect(agentsForHour({ inbound: 0, outbound: 0, chats: 30 }, rules)).toBeLessThan(agentsForHour({ inbound: 0, outbound: 0, chats: 30 }, { ...rules, chatsPerAgent: 1 }));
  });
});
