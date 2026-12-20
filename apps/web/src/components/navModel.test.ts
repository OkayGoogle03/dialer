import { describe, expect, it } from 'vitest';
import { MODULES, flatScreens, visibleModules, whereAmI } from './navModel';

describe('side bar modules', () => {
  it('groups screens into modules in a fixed order', () => {
    expect(MODULES.map((m) => m.label)).toEqual(['Dashboard', 'Calling', 'Monitoring', 'CRM', 'Campaigns', 'Reports', 'Telephony', 'Administration', 'Download App', 'Help']);
    expect(MODULES.find((m) => m.id === 'crm')!.items.map((i) => i.label)).toEqual(['Leads', 'Callbacks', 'Do Not Call', 'Consent', 'Knowledge Base']);
  });

  it('splits the reports under headings, each kept together', () => {
    const groups = MODULES.find((m) => m.id === 'reports')!.items.map((i) => i.group);
    expect(groups.every(Boolean)).toBe(true);
    expect(groups.filter((g, n) => g !== groups[n - 1])).toEqual(['People', 'Calls', 'Campaigns']);
  });

  it('hides screens a person may not open, and modules left with none', () => {
    const agent = visibleModules(MODULES, (p) => ['calls:make', 'contacts:read', 'campaigns:read'].includes(p));
    expect(agent.map((m) => m.id)).toEqual(['dashboard', 'calling', 'crm', 'campaigns', 'download', 'help']);
    expect(agent.find((m) => m.id === 'calling')!.items.map((i) => i.label)).toEqual(['Agent Console', 'Softphone', 'Call History', 'Chats']);
    expect(visibleModules(MODULES, () => true)).toHaveLength(10);
    expect(MODULES.find((m) => m.id === 'reports')!.items).toHaveLength(12);
  });

  it('finds the module and screen for an address, a query winning over the plain path', () => {
    expect(whereAmI(MODULES, '/', '').leaf?.label).toBe('Dashboard');
    expect(whereAmI(MODULES, '/dnc', '').module?.id).toBe('crm');
    expect(whereAmI(MODULES, '/call-servers', '?tab=prefixes').leaf?.label).toBe('Dial Prefixes');
    expect(whereAmI(MODULES, '/call-servers', '').leaf?.label).toBe('Call Servers');
    expect(whereAmI(MODULES, '/campaigns', '?tab=dispositions').leaf?.label).toBe('Call Outcomes');
    expect(whereAmI(MODULES, '/nowhere', '')).toEqual({});
  });

  it('names flat screens with their module for the jump bar', () => {
    const names = flatScreens(MODULES).map((s) => s.label);
    expect(names).toContain('CRM › Leads');
    expect(names).toContain('Dashboard');
  });
});
