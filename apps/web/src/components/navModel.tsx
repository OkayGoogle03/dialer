import type { ReactNode } from 'react';
import { Building2, CircleHelp, Contact, Download, FileBarChart, Gauge, LayoutDashboard, Megaphone, PhoneCall, Server, UserCog } from 'lucide-react';

/** A screen. A query in `to` (?tab=) is part of its address. */
export interface NavLeaf { to: string; label: string; perm?: string; end?: boolean; /** A heading inside a long module; screens with the same one sit together. */ group?: string }
/** A module is one group in the side bar. A module with one screen is a plain link; with several, it opens to show them. */
export interface NavModule { id: string; label: string; icon: ReactNode; items: NavLeaf[] }

const I = 20;

export const MODULES: NavModule[] = [
  { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard size={I} />, items: [{ to: '/', label: 'Dashboard', end: true }] },
  { id: 'calling', label: 'Calling', icon: <PhoneCall size={I} />, items: [
    { to: '/agent-console', label: 'Agent Console', perm: 'calls:make' },
    { to: '/softphone', label: 'Softphone', perm: 'calls:make' },
    { to: '/call-history', label: 'Call History', perm: 'calls:make' },
    { to: '/chats', label: 'Chats', perm: 'calls:make' },
    { to: '/live-calls', label: 'Live Calls', perm: 'transcripts:read_all' },
    { to: '/call-lists', label: 'Call Lists', perm: 'caller_import:manage' },
  ] },
  { id: 'monitor', label: 'Monitoring', icon: <Gauge size={I} />, items: [
    { to: '/supervisor', label: 'Supervisor Console', perm: 'calls:monitor' },
    { to: '/wallboard', label: 'Wallboard', perm: 'calls:monitor' },
    { to: '/quality', label: 'Quality', perm: 'transcripts:read_all' },
    { to: '/workforce', label: 'Workforce', perm: 'calls:monitor' },
  ] },
  { id: 'crm', label: 'CRM', icon: <Contact size={I} />, items: [
    { to: '/leads', label: 'Leads', perm: 'contacts:read' },
    { to: '/callbacks', label: 'Callbacks', perm: 'contacts:read' },
    { to: '/dnc', label: 'Do Not Call', perm: 'contacts:read' },
    { to: '/consent', label: 'Consent', perm: 'contacts:read' },
    { to: '/knowledge', label: 'Knowledge Base', perm: 'contacts:read' },
  ] },
  { id: 'campaigns', label: 'Campaigns', icon: <Megaphone size={I} />, items: [
    { to: '/campaigns', label: 'Campaigns', perm: 'campaigns:read' },
    { to: '/campaigns?tab=dispositions', label: 'Call Outcomes', perm: 'campaigns:read' },
    { to: '/campaigns?tab=skills', label: 'Skills', perm: 'campaigns:read' },
  ] },
  { id: 'reports', label: 'Reports', icon: <FileBarChart size={I} />, items: [
    { to: '/reports?r=agent-performance', label: 'Agent Performance', perm: 'reports:read', group: 'People' },
    { to: '/reports?r=team-performance', label: 'Team Performance', perm: 'reports:read', group: 'People' },
    { to: '/reports?r=productivity', label: 'Productivity', perm: 'reports:read', group: 'People' },
    { to: '/reports?r=login-logout', label: 'Login and Logout', perm: 'reports:read', group: 'People' },
    { to: '/reports?r=breaks', label: 'Breaks', perm: 'reports:read', group: 'People' },
    { to: '/reports?r=call-detail', label: 'Call Detail', perm: 'reports:read', group: 'Calls' },
    { to: '/reports?r=call-cost', label: 'Call Costs', perm: 'reports:read', group: 'Calls' },
    { to: '/reports?r=hourly-calls', label: 'Calls by Hour', perm: 'reports:read', group: 'Calls' },
    { to: '/reports?r=disposition', label: 'Call Outcomes', perm: 'reports:read', group: 'Calls' },
    { to: '/reports?r=campaign-performance', label: 'Campaign Performance', perm: 'reports:read', group: 'Campaigns' },
    { to: '/reports?r=callbacks', label: 'Callbacks', perm: 'reports:read', group: 'Campaigns' },
    { to: '/reports?r=dnc', label: 'Do Not Call', perm: 'reports:read', group: 'Campaigns' },
  ] },
  { id: 'telephony', label: 'Telephony', icon: <Server size={I} />, items: [
    { to: '/call-servers', label: 'Call Servers', perm: 'master_data:read' },
    { to: '/call-servers?tab=sip', label: 'SIP Accounts', perm: 'call_servers:manage' },
    { to: '/call-servers?tab=prefixes', label: 'Dial Prefixes', perm: 'call_servers:manage' },
    { to: '/caller-id', label: 'Caller ID', perm: 'tenant:manage' },
  ] },
  { id: 'admin', label: 'Administration', icon: <UserCog size={I} />, items: [
    { to: '/users', label: 'Users', perm: 'users:read', group: 'People and access' },
    { to: '/teams', label: 'Teams', perm: 'users:read', group: 'People and access' },
    { to: '/roles', label: 'Roles', perm: 'roles:manage', group: 'People and access' },
    { to: '/security-settings', label: 'Security', perm: 'tenant:manage', group: 'People and access' },
    { to: '/chat-settings', label: 'Web Chat', perm: 'tenant:manage', group: 'Calls and chat' },
    { to: '/alert-phrases', label: 'Alert Phrases', perm: 'tenant:manage', group: 'Calls and chat' },
    { to: '/suggested-replies', label: 'Suggested Replies', perm: 'tenant:manage', group: 'Calls and chat' },
    { to: '/integrations', label: 'Integrations', perm: 'tenant:manage', group: 'Company' },
    { to: '/settings/branding', label: 'Branding', perm: 'branding:manage', group: 'Company' },
  ] },
  { id: 'download', label: 'Download App', icon: <Download size={I} />, items: [{ to: '/download', label: 'Download App' }] },
  { id: 'help', label: 'Help', icon: <CircleHelp size={I} />, items: [{ to: '/help', label: 'Help' }] },
];

export const PLATFORM_MODULES: NavModule[] = [
  { id: 'overview', label: 'Overview', icon: <LayoutDashboard size={I} />, items: [{ to: '/platform', label: 'Overview', end: true }] },
  { id: 'tenants', label: 'Tenants', icon: <Building2 size={I} />, items: [{ to: '/platform/tenants', label: 'Tenants' }] },
];

/** What a person may open: screens they lack permission for are dropped, and a module left with none is dropped. */
export function visibleModules(mods: NavModule[], can: (perm: string) => boolean): NavModule[] {
  return mods.map((m) => ({ ...m, items: m.items.filter((i) => !i.perm || can(i.perm)) })).filter((m) => m.items.length > 0);
}

/** The module and screen for the current address. An address with a query (?tab=) beats the same path without one. */
export function whereAmI(mods: NavModule[], pathname: string, search: string): { module?: NavModule; leaf?: NavLeaf } {
  const here = pathname + search;
  for (const m of mods) { const leaf = m.items.find((i) => i.to === here); if (leaf) return { module: m, leaf }; }
  for (const m of mods) { const leaf = m.items.find((i) => (i.end ? i.to === pathname : i.to.split('?')[0] === pathname)); if (leaf) return { module: m, leaf }; }
  return {};
}

export const flatScreens = (mods: NavModule[]) => mods.flatMap((m) => m.items.map((i) => ({ ...i, module: m, icon: m.icon, label: m.items.length > 1 ? `${m.label} › ${i.label}` : i.label })));

