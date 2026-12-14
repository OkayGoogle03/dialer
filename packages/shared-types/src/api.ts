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

export const CONSENT_TYPES = ['calling', 'sms', 'email', 'recording'] as const;
export type ConsentType = (typeof CONSENT_TYPES)[number];
export const CALLBACK_STATUSES = ['pending', 'done', 'cancelled'] as const;
export type CallbackStatus = (typeof CALLBACK_STATUSES)[number];

export interface DncView { id: string; phone: string; reason: string | null; source: string; addedByName: string | null; createdAt: string }
export interface DncPage { items: DncView[]; total: number; page: number; pageSize: number }
export interface DncImportResult { total: number; added: number; duplicates: number; invalid: number; errors: { row: number; reason: string }[] }
export interface DncHistoryEntry { id: string; phone: string; action: string; userName: string | null; detail: string | null; createdAt: string }
export interface Eligibility { phone: string | null; callable: boolean; reasons: string[] }
export interface ConsentView { id: string; phone: string; type: ConsentType; status: 'granted' | 'withdrawn'; source: string; note: string | null; recordedByName: string | null; createdAt: string }
export interface CallbackView {
  id: string; leadId: string; leadName: string; leadPhone: string; userId: string | null; userName: string | null;
  scheduledAt: string; status: CallbackStatus; overdue: boolean; note: string | null; completedAt: string | null;
}

export const AGENT_STATES = ['logged_out', 'available', 'ringing', 'in_call', 'after_call_work', 'break', 'offline'] as const;
export type AgentState = (typeof AGENT_STATES)[number];
export interface AgentStateView { state: AgentState; since: string }
export interface AgentLiveView extends AgentStateView { userId: string; displayName: string; teamName: string | null }
export interface NextLead { lead: LeadDetail; campaign: { id: string; name: string; type: CampaignType; script: string | null } | null; dispositions: DispositionView[]; reason: string }

export interface CampaignQueue {
  byStatus: Record<string, number>;
  /** leads an agent may be given right now: open status, not archived, not on the Do Not Call list */
  callable: number;
  blockedByDnc: number;
  unassigned: number;
  callbacksWaiting: number;
}
export interface CallerLookup { found: boolean; leadId: string | null; name: string | null; status: LeadStatus | null; campaignName: string | null; assignedToMe: boolean }
export interface MissedCall { id: string; from: string; at: string; leadName: string | null; agentName: string | null }

export const TRANSCRIPTION_LANGUAGES = ['en', 'hi', 'mr'] as const;
export type TranscriptionLanguage = (typeof TRANSCRIPTION_LANGUAGES)[number];
export interface TranscriptionStatus { enabled: boolean; ready: boolean }
export interface TranscriptionSettingsView { enabled: boolean; languages: string[]; ready: boolean }
/** Worked out from the saved lines of a call. Times are those of the lines, so they are close, not exact. */
export interface TalkMeasures { agentTalkMs: number; customerTalkMs: number; silenceCount: number; silenceMs: number; overlapCount: number; overlapMs: number }
/** Decides the colour: 'risk' red (refund, fraud), 'sensitive' blue (card, PIN, blocking), 'request' green (balance, KYC, Aadhaar). */
export const PHRASE_CATEGORIES = ['risk', 'sensitive', 'request'] as const;
export type PhraseCategory = (typeof PHRASE_CATEGORIES)[number];
export interface FlaggedPhrase { phrase: string; category: PhraseCategory }
export interface PhraseHit { phrase: string; category: PhraseCategory; speaker: 'agent' | 'customer'; startMs: number }
export interface TranscriptView { lines: { speaker: 'agent' | 'customer'; startMs: number; endMs: number; text: string }[]; measures: TalkMeasures | null; alerts: PhraseHit[] }
/** A ready answer the company wrote; `words` empty: offered for a question no other topic covers. */
export interface SuggestedReplyView { id: string; topic: string; words: string[]; replies: string[] }
export interface AlertPhraseView { id: string; phrase: string; category: PhraseCategory; createdAt: string }
/** One answered call that is going on now, for the supervisor's screen. */
export interface LiveCallView { callId: string; agentName: string | null; direction: 'received' | 'dialled'; number: string | null; answeredAt: string; measures: TalkMeasures | null; phrases: FlaggedPhrase[] }
/** What a softphone needs to stream one call's audio for a short while. */
export interface TranscriptionGrant { provider: string; url: string; protocols: string[]; expiresIn: number; sampleRate: number }
