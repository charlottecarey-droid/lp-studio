import { useLocation, Redirect } from "wouter";
import { AppLayout } from "@/components/layout/app-layout";
import { useAuth } from "@/context/AuthContext";
import { resolveFeatures } from "@/lib/plan-features";
import { GeneralContent } from "./GeneralPage";
import { DomainContent } from "./DomainPage";
import { SeoContent } from "./SeoPage";
import { HeatScoringContent } from "./HeatScoringPage";
import { NotificationsContent } from "./NotificationsPage";
import { EmailTemplatesContent } from "./EmailPage";
import { EmailSendingContent } from "./EmailSendingPage";
import { AlertRecipientsContent } from "./AlertRecipients";
import { TemplateSettingsContent } from "./TemplateSettingsPage";
import { IntegrationsSettingsContent } from "./IntegrationsSettingsPage";
import { ClaudeConnectorContent } from "./ClaudeConnectorPage";
import { GmailSendingContent } from "./GmailSendingPage";
import { AutomaticRoomsSection, StandardFilesManager } from "@/components/analytics/PageRoomPanel";

type TabId = "general" | "domain" | "seo" | "scoring" | "templates" | "integrations" | "hubs" | "email" | "claude" | "gmail";
type EmailSubTab = "templates" | "sending" | "recipients" | "preferences";

const TABS: { id: TabId; label: string; path: string; adminOnly: boolean }[] = [
  { id: "general", label: "General", path: "/settings/general", adminOnly: true },
  // "Domains" (Phase 3): landing-page domain + workspace URL + email-sending
  // pointer, one page. Path stays /settings/domain — the userGuide appPath,
  // poller CTA, and welcome email all link it.
  { id: "domain", label: "Domains", path: "/settings/domain", adminOnly: true },
  { id: "seo", label: "SEO", path: "/settings/seo", adminOnly: true },
  { id: "scoring", label: "Lead scoring", path: "/settings/scoring", adminOnly: true },
  { id: "templates", label: "Templates", path: "/settings/templates", adminOnly: true },
  { id: "integrations", label: "Integrations", path: "/settings/integrations", adminOnly: true },
  // Partnerships (each customer still gets a "hub"): automatic creation from the signed-accounts sheet and the files every hub gets.
  { id: "hubs", label: "Partnerships", path: "/settings/partnerships", adminOnly: true },
  { id: "email", label: "Email", path: "/settings/email", adminOnly: false },
  // Personal: each member connects their own Claude (routes/mcp.ts).
  { id: "claude", label: "Claude", path: "/settings/claude", adminOnly: false },
  // Personal: each member connects their own Gmail to send from (routes/lp/googleConnect.ts).
  { id: "gmail", label: "Gmail", path: "/settings/gmail", adminOnly: false },
];

// Map a settings URL to the active tab + (for Email) sub-tab. Old, separate
// settings URLs (/settings/notifications, /settings/email) deep-link straight
// into the consolidated hub at the right place.
function resolveRoute(location: string): { tab: TabId; emailSub: EmailSubTab } {
  if (location.startsWith("/settings/domain")) return { tab: "domain", emailSub: "templates" };
  if (location.startsWith("/settings/seo")) return { tab: "seo", emailSub: "templates" };
  if (location.startsWith("/settings/scoring")) return { tab: "scoring", emailSub: "templates" };
  if (location.startsWith("/settings/templates")) return { tab: "templates", emailSub: "templates" };
  if (location.startsWith("/settings/integrations")) return { tab: "integrations", emailSub: "templates" };
  if (location.startsWith("/settings/partnerships")) return { tab: "hubs", emailSub: "templates" };
  if (location.startsWith("/settings/claude")) return { tab: "claude", emailSub: "templates" };
  if (location.startsWith("/settings/gmail")) return { tab: "gmail", emailSub: "templates" };
  if (location.startsWith("/settings/notifications")) return { tab: "email", emailSub: "preferences" };
  if (location.startsWith("/settings/email/sending")) return { tab: "email", emailSub: "sending" };
  if (location.startsWith("/settings/email/recipients")) return { tab: "email", emailSub: "recipients" };
  if (location.startsWith("/settings/email")) return { tab: "email", emailSub: "templates" };
  // /settings and /settings/general both land on General.
  return { tab: "general", emailSub: "templates" };
}

export default function SettingsPage() {
  const [location, setLocation] = useLocation();
  const { user } = useAuth();
  const canManage = (user?.isAdmin ?? false) || !!user?.permissions?.["settings"];

  const { tab, emailSub } = resolveRoute(location);

  // Non-admins can only see the Email tab (for personal Preferences). If they
  // deep-link into an admin-only tab, bounce them to their preferences. The
  // server re-checks every admin endpoint regardless.
  if (!canManage && tab !== "email" && tab !== "claude" && tab !== "gmail") {
    return <Redirect to="/settings/notifications" />;
  }
  // A non-admin on the Email tab is forced onto the Preferences sub-tab.
  const effectiveEmailSub: EmailSubTab = canManage ? emailSub : "preferences";

  // Partner Workspaces are run from the Sales Console, so a plan without it has nothing to set up here.
  const hasHubs = resolveFeatures(user).salesConsole;
  const visibleTabs = TABS.filter((t) => (canManage || !t.adminOnly) && (t.id !== "hubs" || hasHubs));

  function go(path: string) {
    setLocation(path);
  }

  const emailSubTabs: { id: EmailSubTab; label: string; path: string; adminOnly: boolean }[] = [
    { id: "templates", label: "Templates", path: "/settings/email", adminOnly: true },
    { id: "sending", label: "Sending", path: "/settings/email/sending", adminOnly: true },
    { id: "recipients", label: "Alert recipients", path: "/settings/email/recipients", adminOnly: true },
    { id: "preferences", label: "Preferences", path: "/settings/notifications", adminOnly: false },
  ];
  const visibleEmailSubTabs = emailSubTabs.filter((t) => canManage || !t.adminOnly);

  return (
    <AppLayout>
      <div className="p-6 max-w-4xl mx-auto">
        <h1 className="text-2xl font-semibold tracking-tight mb-4">Settings</h1>

        {/* Top-level tabs */}
        <div className="border-b border-border mb-6">
          <nav className="-mb-px flex gap-1 overflow-x-auto" role="tablist">
            {visibleTabs.map((t) => {
              const active = t.id === tab;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => go(t.path)}
                  data-testid={`settings-tab-${t.id}`}
                  className={`whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${
                    active
                      ? "border-primary text-foreground"
                      : "border-transparent text-muted-foreground hover:text-foreground hover:border-border"
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Tab content */}
        {tab === "claude" && <ClaudeConnectorContent />}
        {tab === "gmail" && <GmailSendingContent />}
        {tab === "general" && <GeneralContent />}
        {tab === "domain" && <DomainContent />}
        {tab === "seo" && <SeoContent />}
        {tab === "scoring" && canManage && <HeatScoringContent />}
        {tab === "templates" && canManage && <TemplateSettingsContent />}
        {tab === "integrations" && canManage && <IntegrationsSettingsContent />}
        {tab === "hubs" && canManage && hasHubs && (
          <div className="space-y-8" data-testid="settings-partner-hubs">
            <p className="text-sm text-muted-foreground">
              Applies to every workspace. A workspace’s own settings are on its page.
            </p>
            <AutomaticRoomsSection />
            <StandardFilesManager />
          </div>
        )}
        {tab === "email" && (
          <div className="space-y-6">
            <div className="flex gap-1 rounded-lg bg-muted p-1 w-fit" role="tablist">
              {visibleEmailSubTabs.map((s) => {
                const active = s.id === effectiveEmailSub;
                return (
                  <button
                    key={s.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => go(s.path)}
                    data-testid={`settings-email-subtab-${s.id}`}
                    className={`whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                      active
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>

            {effectiveEmailSub === "templates" && canManage && <EmailTemplatesContent />}
            {effectiveEmailSub === "sending" && canManage && <EmailSendingContent />}
            {effectiveEmailSub === "recipients" && canManage && <AlertRecipientsContent />}
            {effectiveEmailSub === "preferences" && <NotificationsContent />}
          </div>
        )}
      </div>
    </AppLayout>
  );
}
