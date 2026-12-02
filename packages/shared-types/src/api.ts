/** Response shapes of the /api/v1 REST API shared by web, desktop and tests. */

export interface Page<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface Branding {
  productName: string;
  logoUrl: string | null;
  faviconUrl?: string | null;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  supportEmail?: string | null;
}

export interface Me {
  user: { id: string; email: string; displayName: string; status: string };
  tenant: { id: string; slug: string; name: string };
  branding: Branding | null;
  roles: string[];
  permissions: string[];
  isPlatformAdmin: boolean;
}

export interface UserView {
  id: string;
  email: string;
  displayName: string;
  status: 'active' | 'disabled' | 'invited';
  roles: string[];
  teamId: string | null;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface RoleView {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissions: string[];
  userCount: number;
}

export interface TeamView {
  id: string;
  name: string;
  department: string | null;
  leaderUserId: string | null;
  memberCount: number;
  createdAt: string;
}

export type TenantStatus = 'active' | 'suspended' | 'closed';

export interface TenantSummary {
  id: string;
  slug: string;
  name: string;
  status: TenantStatus;
  isPlatform: boolean;
  customDomain: string | null;
  planKey: string | null;
  userCount: number;
  suspendedAt: string | null;
  suspendedReason: string | null;
  createdAt: string;
}

export const LEAD_STATUSES = ['new', 'assigned', 'pending', 'interested', 'not_interested', 'callback', 'no_answer', 'invalid_number', 'converted', 'closed'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export const CAMPAIGN_TYPES = ['manual', 'preview', 'progressive', 'inbound', 'blended', 'predictive'] as const;
export type CampaignType = (typeof CAMPAIGN_TYPES)[number];
export const CAMPAIGN_STATUSES = ['draft', 'active', 'paused', 'stopped'] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export interface DispositionView {
  id: string;
  code: string;
  name: string;
  leadStatus: LeadStatus;
  requiresCallback: boolean;
  isSystem: boolean;
  active: boolean;
  sortOrder: number;
}

export interface CampaignView {
  id: string;
  name: string;
  type: CampaignType;
  status: CampaignStatus;
  description: string | null;
  script: string | null;
  startsAt: string | null;
  endsAt: string | null;
  windowStart: string | null;
  windowEnd: string | null;
  leadCount: number;
  agentCount: number;
  teamCount: number;
  createdAt: string;
}

export interface CampaignDetail extends CampaignView {
  agentIds: string[];
  teamIds: string[];
  dispositionIds: string[];
}

export interface LeadView {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  company: string | null;
  source: string | null;
  status: LeadStatus;
  campaignId: string | null;
  campaignName: string | null;
  assignedUserId: string | null;
  assignedUserName: string | null;
  remarks: string | null;
  nextFollowUpAt: string | null;
  archivedAt: string | null;
  createdAt: string;
}

export interface LeadHistoryEntry { id: string; kind: string; userName: string | null; summary: string; createdAt: string }
export interface LeadDetail extends LeadView { history: LeadHistoryEntry[] }
export interface LeadPage { items: LeadView[]; total: number; page: number; pageSize: number }
export interface LeadImportResult { total: number; created: number; duplicates: number; invalid: number; errors: { row: number; reason: string }[] }
