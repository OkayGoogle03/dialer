import { StrictMode, ReactNode } from 'react';
import { pagerText } from '@dialer/ui';
import { t } from './i18n';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { PreferencesProvider } from './preferences/PreferencesContext';
import { Shell } from './components/Shell';
import { BrandingPage } from './pages/BrandingPage';
import { DashboardPage } from './pages/DashboardPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { LoginPage } from './pages/LoginPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { UsersPage } from './pages/UsersPage';
import { RolesPage } from './pages/RolesPage';
import { TeamsPage } from './pages/TeamsPage';
import { PlatformTenantsPage } from './pages/PlatformTenantsPage';
import { PlatformOverviewPage } from './pages/PlatformOverviewPage';
import { CallServersPage } from './pages/CallServersPage';
import { CallListsPage } from './pages/CallListsPage';
import { CallHistoryPage } from './pages/CallHistoryPage';
import { CallDetailsPage } from './pages/CallDetailsPage';
import { DownloadPage } from './pages/DownloadPage';
import { HelpPage } from './pages/HelpPage';
import { SoftphonePage } from './pages/SoftphonePage';
import { LeadsPage } from './pages/LeadsPage';
import { CampaignsPage } from './pages/CampaignsPage';
import { DncPage } from './pages/DncPage';
import { ReportsPage } from './pages/ReportsPage';
import { IntegrationsPage } from './pages/IntegrationsPage';
import { AgentConsolePage } from './pages/AgentConsolePage';
import { ConsentPage } from './pages/ConsentPage';
import { KnowledgePage } from './pages/KnowledgePage';
import { CallbacksPage } from './pages/CallbacksPage';
import { LiveCallsPage } from './pages/LiveCallsPage';
import { AlertPhrasesPage } from './pages/AlertPhrasesPage';
import { SuggestedRepliesPage } from './pages/SuggestedRepliesPage';
import { ChatEmbed } from './chat/ChatEmbed';
import { ChatSettingsPage } from './pages/ChatSettingsPage';
import { CallerIdPage } from './pages/CallerIdPage';
import { ChatsPage } from './pages/ChatsPage';
import { ProfilePage } from './pages/ProfilePage';
import { SecuritySettingsPage } from './pages/SecuritySettingsPage';
import { QualityPage } from './pages/QualityPage';
import { SupervisorPage } from './pages/SupervisorPage';
import { WorkforcePage } from './pages/WorkforcePage';
import { WallboardPage } from './pages/WallboardPage';
import { DialogHost } from '@dialer/ui';
import '@dialer/ui/styles.css';

Object.assign(pagerText, { size: t('Rows per page'), previous: t('Previous'), next: t('Next'), page: t('Page {page} of {pages}'), count: t('{from}–{to} of {total} records') });

function RequireAuth({ children, perm }: { children: ReactNode; perm?: string }) {
  const { me, loading, can } = useAuth();
  if (loading) return <div className="empty">Loading…</div>;
  if (!me) return <Navigate to="/login" replace />;
  if (perm && !can(perm)) return <div className="error" role="alert">You do not have access to this page.</div>;
  return <>{children}</>;
}

/** Layout route for every tenant screen: a platform super admin has no tenant, so they are sent to the platform console. */
function TenantOnly() {
  const { me } = useAuth();
  return me?.isPlatformAdmin ? <Navigate to="/platform" replace /> : <Outlet />;
}

function RequirePlatform({ children }: { children: ReactNode }) {
  const { me } = useAuth();
  return me?.isPlatformAdmin ? <>{children}</> : <div className="error" role="alert">Platform administrator access required.</div>;
}

const root = createRoot(document.getElementById('root')!);
const app = (
  <StrictMode>
    <AuthProvider>
      <PreferencesProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route element={<RequireAuth><Shell /></RequireAuth>}>
            <Route path="profile" element={<ProfilePage />} />
            <Route path="platform" element={<RequirePlatform><PlatformOverviewPage /></RequirePlatform>} />
            <Route path="platform/tenants" element={<RequirePlatform><PlatformTenantsPage /></RequirePlatform>} />
            <Route element={<TenantOnly />}>
            <Route index element={<DashboardPage />} />
            <Route path="users" element={<RequireAuth perm="users:read"><UsersPage /></RequireAuth>} />
            <Route path="teams" element={<RequireAuth perm="users:read"><TeamsPage /></RequireAuth>} />
            <Route path="roles" element={<RequireAuth perm="roles:manage"><RolesPage /></RequireAuth>} />
            <Route path="leads" element={<RequireAuth perm="contacts:read"><LeadsPage /></RequireAuth>} />
            <Route path="integrations" element={<RequireAuth perm="tenant:manage"><IntegrationsPage /></RequireAuth>} />
            <Route path="reports" element={<RequireAuth perm="reports:read"><ReportsPage /></RequireAuth>} />
            <Route path="dnc" element={<RequireAuth perm="contacts:read"><DncPage /></RequireAuth>} />
            <Route path="consent" element={<RequireAuth perm="contacts:read"><ConsentPage /></RequireAuth>} />
            <Route path="knowledge" element={<RequireAuth perm="contacts:read"><KnowledgePage /></RequireAuth>} />
            <Route path="callbacks" element={<RequireAuth perm="contacts:read"><CallbacksPage /></RequireAuth>} />
            <Route path="campaigns" element={<RequireAuth perm="campaigns:read"><CampaignsPage /></RequireAuth>} />
            <Route path="call-servers" element={<RequireAuth perm="master_data:read"><CallServersPage /></RequireAuth>} />
            <Route path="call-lists" element={<RequireAuth perm="caller_import:manage"><CallListsPage /></RequireAuth>} />
            <Route path="caller-import" element={<Navigate to="/call-lists" replace />} />
            <Route path="processes" element={<Navigate to="/call-lists" replace />} />
            <Route path="agent-console" element={<RequireAuth perm="calls:make"><AgentConsolePage /></RequireAuth>} />
            <Route path="softphone" element={<RequireAuth perm="calls:make"><SoftphonePage /></RequireAuth>} />
            <Route path="call-history" element={<RequireAuth perm="calls:make"><CallHistoryPage /></RequireAuth>} />
            <Route path="call-history/:id" element={<RequireAuth perm="calls:make"><CallDetailsPage /></RequireAuth>} />
            <Route path="workforce" element={<RequireAuth perm="calls:monitor"><WorkforcePage /></RequireAuth>} />
            <Route path="supervisor" element={<RequireAuth perm="calls:monitor"><SupervisorPage /></RequireAuth>} />
            <Route path="security-settings" element={<RequireAuth perm="tenant:manage"><SecuritySettingsPage /></RequireAuth>} />
            <Route path="caller-id" element={<RequireAuth perm="tenant:manage"><CallerIdPage /></RequireAuth>} />
            <Route path="chats" element={<RequireAuth perm="calls:make"><ChatsPage /></RequireAuth>} />
            <Route path="chat-settings" element={<RequireAuth perm="tenant:manage"><ChatSettingsPage /></RequireAuth>} />
            <Route path="quality" element={<RequireAuth perm="transcripts:read_all"><QualityPage /></RequireAuth>} />
            <Route path="live-calls" element={<RequireAuth perm="transcripts:read_all"><LiveCallsPage /></RequireAuth>} />
            <Route path="alert-phrases" element={<RequireAuth perm="tenant:manage"><AlertPhrasesPage /></RequireAuth>} />
            <Route path="suggested-replies" element={<RequireAuth perm="tenant:manage"><SuggestedRepliesPage /></RequireAuth>} />
            <Route path="download" element={<DownloadPage />} />
            <Route path="help" element={<HelpPage />} />
            <Route path="dialer" element={<Navigate to="/softphone" replace />} />
            <Route path="settings/branding" element={<RequireAuth perm="branding:manage"><BrandingPage /></RequireAuth>} />
            </Route>
          </Route>
          <Route path="wallboard" element={<RequireAuth perm="calls:monitor"><WallboardPage /></RequireAuth>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
      <DialogHost />
      </PreferencesProvider>
    </AuthProvider>
  </StrictMode>
);
// the visitor's chat window (shown in a frame on a company's website) has no sign-in and none of the app around it
root.render(location.pathname === '/chat-embed' ? <ChatEmbed /> : app);
