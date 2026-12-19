import { describe, expect, it } from 'vitest';
import { applyDashboard, DashCard, move, toSaved } from './dashboardLayout';

const cards = (...ids: string[]): DashCard[] => ids.map((id) => ({ id, title: id, show: true, fixed: id === 'results' }));
const all = cards('results', 'setup', 'calls', 'live');

describe('dashboard layout', () => {
  it('is the usual order with every card when nothing was chosen', () => {
    expect(applyDashboard(all, null)).toEqual({ order: ['results', 'setup', 'calls', 'live'], visible: ['results', 'setup', 'calls', 'live'] });
  });
  it('hides the chosen cards and keeps the person\'s order, with new cards after it', () => {
    const l = applyDashboard(all, { hidden: ['setup'], order: ['live', 'calls'] });
    expect(l.order).toEqual(['live', 'calls', 'results', 'setup']);
    expect(l.visible).toEqual(['live', 'calls', 'results']);
  });
  it('ignores saved names that are not cards or not allowed for this person', () => {
    const l = applyDashboard(cards('calls', 'live'), { hidden: ['today', 'live'], order: ['people', 'live'] });
    expect(l).toEqual({ order: ['live', 'calls'], visible: ['calls'] });
  });
  it('moves a card without touching the fixed one, and not past the ends', () => {
    const l = applyDashboard(all, null);
    expect(move(l, 'calls', -1, ['results']).order).toEqual(['results', 'calls', 'setup', 'live']);
    expect(move(l, 'setup', -1, ['results'])).toBe(l);
    expect(move(l, 'live', 1, ['results'])).toBe(l);
  });
  it('saves what is hidden and the order', () => {
    expect(toSaved({ order: ['a', 'b', 'c'], visible: ['a', 'c'] })).toEqual({ hidden: ['b'], order: ['a', 'b', 'c'] });
  });
});
