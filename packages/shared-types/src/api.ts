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
  /** two-step login: whether this person uses it, whether the company requires it, and whether they must set it up now */
  twoStep: { enabled: boolean; required: boolean; setupRequired: boolean };
  /** agents see customers' numbers with the middle digits hidden */
  maskNumbers: boolean;
  /** sign out after this many minutes without activity; 0 = never */
  idleMinutes: number;
  /** the company's password rule, and whether this person's password must be changed before anything else */
  password: { minLength: number; maxAgeDays: number; changeRequired: boolean };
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

export const LEAD_STATUSES = ['new', 'assigned', 'pending', 'interested', 'not_interested', 'callback', 'no_answer', 'invalid_number', 'converted', 'closed', 'expired', 'failed'] as const;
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
  /** dialing rules; empty means no limit */
  maxAttempts: number | null;
  maxAttemptsPerDay: number | null;
  maxDaysAfterFirst: number | null;
  minGapMinutes: number | null;
  /** what a lead becomes when the limits are used up */
  whenExhausted: 'expired' | 'failed';
  skillId: string | null;
  skillName: string | null;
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
  /** the company's own fields, by their key */
  customValues?: Record<string, string>;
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
export interface CallerIdSettings { mode: "off" | "sticky" | "rotate"; numbers: { id: string; phone: string; label: string | null }[] }
export interface Preferences { dashboard: { hidden: string[]; order: string[] } | null; language: "en" | "hi" }
export interface WorkflowRuleView {
  id: string; name: string; dispositionId: string; dispositionName: string | null;
  action: "callback" | "status" | "notice" | "email" | "sms"; callbackHours: number | null; status: string | null; message: string | null; active: boolean;
}
export interface LeadFieldView {
  id: string; key: string; label: string; labelHi: string | null; type: "text" | "number" | "date" | "choice"; choices: string[]; sortOrder: number; active: boolean;
}
export interface CustomerViewItem { kind: "call" | "chat" | "callback" | "history"; id: string; at: string; summary: string }
/** Calls, chats, callbacks and lead history of one customer, as one timeline. */
export interface CustomerView {
  days: number;
  calls: { total: number; answered: number; missedIncoming: number; talkSeconds: number };
  chats: { total: number; rated: number; averageRating: number | null };
  callbacks: { pending: number };
  firstContact: string | null;
  lastContact: string | null;
  recent: CustomerViewItem[];
}
/** The lead a chat visitor matches, by the number or e-mail they gave; null when none this person may see. */
export interface ChatCustomer { lead: { id: string; name: string } | null; view: CustomerView | null }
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
export const QA_KINDS = ["says", "avoids", "talk_share", "silences", "overlaps"] as const;
export const QA_PLACES = ["any", "start", "end"] as const;
export type Sentiment = "positive" | "neutral" | "negative";
/** One line of a company's scorecard. says: the agent should say one of the phrases; avoids: the agent must not; the rest read the talk measures. */
export interface QaCriterion {
  name: string;
  kind: (typeof QA_KINDS)[number];
  phrases: string[];
  /** for says: anywhere, in the first seconds of the call or in the last */
  place: (typeof QA_PLACES)[number];
  seconds: number | null;
  /** talk_share: the lowest and highest percent of the talk the agent may have; silences and overlaps: max is the most allowed */
  min: number | null;
  max: number | null;
  weight: number;
}
export interface QaResult { name: string; kind: QaCriterion["kind"]; weight: number; passed: boolean; note: string }
export interface QaEvaluation { callId: string; userId: string | null; agentName: string | null; score: number; sentiment: Sentiment; positiveWords: number; negativeWords: number; results: QaResult[]; evaluatedAt: string }
export interface QaOverview {
  days: number;
  count: number;
  averageScore: number | null;
  sentiment: Record<Sentiment, number>;
  /** calls with a transcript that are not scored yet */
  pending: number;
  agents: { userId: string | null; name: string; count: number; averageScore: number }[];
  criteria: { name: string; count: number; passRate: number }[];
  calls: { callId: string; agentName: string | null; startedAt: string; score: number; sentiment: Sentiment }[];
}
export interface ChatSettings {
  enabled: boolean;
  welcomeMessage: string;
  offlineMessage: string;
  /** chat hours in the company's local time (India time for now), both empty for any time */
  hoursStart: string | null;
  hoursEnd: string | null;
  /** a first reply later than this misses the target */
  firstReplySeconds: number;
  maxChatsPerAgent: number;
  /** a chat with no first reply after this long goes back to the queue for someone else; 0 is off */
  escalateSeconds: number;
  /** a menu-driven bot answers first and hands over to an agent when asked */
  botEnabled: boolean;
  /** visitors can ask to be called instead of chatting */
  callbackEnabled: boolean;
  /** a chat where nothing is said for this long is ended */
  idleMinutes: number;
  /** the chat window first asks how the visitor wants to reach the company, and says how long chat may take */
  selectorEnabled: boolean;
  /** hide the chat option while the estimated wait is longer than this many minutes; 0 never hides it */
  hideChatMinutes: number;
  /** offer a call before chat */
  callFirst: boolean;
}
export interface ChatBotNode { label: string; reply: string; handoff: boolean; children: ChatBotNode[] }
export interface ChatCanned { id: string; title: string; body: string }
export type PublicChatConfig = { enabled: false } | { enabled: true; online: boolean; company: string; welcome: string; offlineMessage: string; callback: boolean; selector?: { waitMinutes: number | null; channels: ("chat" | "call")[] } };
export interface ChatMessageView { seq: number; sender: "visitor" | "agent" | "system" | "bot"; body: string; at: string; file?: { id: string; name: string; size: number } }
/** The visitor's page as their agent sees it, while the visitor agrees to share it. */
export interface CobrowseView { status: "off" | "asked" | "on"; url?: string | null; width?: number; height?: number; scrollX?: number; scrollY?: number; version?: number; page?: string }

export interface ChatThread {
  status: "bot" | "waiting" | "active" | "closed";
  /** the visitor's side: the agent asked to see the page, or is seeing it */
  cobrowse?: "asked" | "on";
  agentName: string | null;
  /** while the bot is answering: what the visitor can pick */
  options?: { id: string; label: string }[];
  rated: boolean;
  messages: ChatMessageView[];
  /** the other side pressed a key a few seconds ago */
  typing?: boolean;
  /** the visitor's view while waiting: place in the queue and how long people have waited today */
  queue?: { position: number; minutes: number | null };
  /** the visitor's view: set when a silent chat is about to be ended */
  endsInSeconds?: number;
  /** only in the agent's view */
  visitorName?: string;
  pageUrl?: string | null;
  visitorContact?: string | null;
  rating?: number | null;
  pageTitle?: string | null;
  referrer?: string | null;
  language?: string | null;
  context?: Record<string, string>;
  escalated?: boolean;
}
export interface ChatInboxItem { id: string; visitorName: string; pageUrl: string | null; status: "waiting" | "active"; startedAt: string; preview: string; needsReply: boolean; overSla: boolean; escalated: boolean }
export interface ChatInbox { enabled: boolean; maxChats: number; firstReplySeconds: number; waiting: ChatInboxItem[]; mine: ChatInboxItem[]; canned: ChatCanned[] }
export interface ChatStats {
  days: number;
  chats: number;
  answered: number;
  unanswered: number;
  waitingNow: number;
  activeNow: number;
  averageFirstReplySeconds: number | null;
  /** share of answered chats whose first reply came within the target */
  slaMetPercent: number | null;
  firstReplySeconds: number;
  averageRating: number | null;
  rated: number;
  /** chats passed back to the queue because nobody replied in time, in the period */
  escalated: number;
  escalateSeconds: number;
  agents: { userId: string; name: string; chats: number; averageFirstReplySeconds: number | null; averageRating: number | null }[];
}
export interface BroadcastView { id: string; message: string; createdAt: string; expiresAt: string }
export interface MonitorAgent extends AgentLiveView {
  callsToday: number;
  answeredToday: number;
  talkSecondsToday: number;
  /** the call the agent is on or ringing for now */
  onCall: { direction: "inbound" | "outbound"; number: string; since: string } | null;
  /** the outcome this agent chose last today */
  lastOutcome: { name: string; at: string } | null;
}
export interface MonitorOverview {
  now: string;
  agents: MonitorAgent[];
  byState: Record<string, number>;
  totals: { callsToday: number; answeredToday: number; missedToday: number; avgTalkSeconds: number; activeCalls: number };
  /** call outcomes recorded today, the most used first */
  outcomes: { name: string; count: number }[];
  campaigns: { id: string; name: string; callable: number; waiting: number; unassigned: number; callbacksWaiting: number; outcomesToday: number }[];
  broadcast: BroadcastView | null;
}
export interface NextLead { lead: LeadDetail; campaign: { id: string; name: string; type: CampaignType; script: string | null } | null; dispositions: DispositionView[]; reason: string }

export interface CampaignQueue {
  byStatus: Record<string, number>;
  /** leads an agent may be given right now: open status, not archived, not on the Do Not Call list */
  callable: number;
  blockedByDnc: number;
  unassigned: number;
  callbacksWaiting: number;
  /** open leads held back for now by the campaign's gap between attempts or its limit for today */
  waiting: number;
}

export interface SkillView { id: string; name: string; agentIds: string[] }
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

export interface WorkforceWeek {
  from: string;
  days: string[];
  agents: { id: string; name: string; team: string | null }[];
  shifts: { id: string; userId: string; day: string; start: string; end: string }[];
}
export interface WorkforceForecast {
  from: string;
  /** weeks of history the figures come from */
  weeks: number;
  /** average talk and after-call work, and average chat */
  callSeconds: number;
  chatSeconds: number;
  days: { date: string; hours: { hour: number; calls: number; chats: number; required: number; planned: number }[] }[];
}
export interface WorkforceTodayRow {
  userId: string; name: string; team: string | null; start: string; end: string; state: string;
  status: 'working' | 'break' | 'away' | 'absent' | 'later' | 'done';
  lateMinutes: number;
}
export interface WorkforceToday { now: string; rows: WorkforceTodayRow[]; unplanned: { userId: string; name: string; state: string }[] }
export interface WorkforceMyShift { day: string; start: string; end: string }
