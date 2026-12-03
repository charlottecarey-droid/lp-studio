import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import {
  Building2,
  Mail,
  Activity,
  Users,
  Globe,
  Paintbrush,
  Shield,
  LogOut,
  ChevronDown,
  Menu,
  X,
  Settings,
  Calculator,
  CalendarDays,
  FileText,
  Wrench,
  LayoutTemplate,
  BookOpen,
  Plug,
  Sparkles,
  Megaphone,
  DoorOpen,
  SquarePen,
  Gift,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import { ModeToggle } from "@/components/layout/mode-toggle";
import { SalesAssistantBar } from "@/components/sales/SalesAssistantBar";
import dandyLogo from "@/assets/dandy-logo.svg";
import { useAuth } from "@/context/AuthContext";
import { useBrandConfig } from "@/context/BrandConfigContext";
import { isRoiCalculatorEnabled } from "@/lib/roi-vocabulary";

/**
 * Task #320 — the Sales Console top nav has a dark green background
 * (#122B21). The Dandy fallback SVG is forced white with `brightness-0
 * invert`, but uploaded brand logos can be any color. To guarantee
 * contrast without flattening multi-color logos or washing out
 * already-light logos, we load the image off-screen, sample its average
 * non-transparent luminance, and only apply `brightness-0 invert` when
 * the logo is dark.
 *
 * Returns:
 *   - true   → logo is dark, force it white via `brightness-0 invert`.
 *   - false  → logo is already light/multi-color, render as-is.
 *   - null   → not yet decided (still loading); the caller falls back
 *             to a color-agnostic light chip so any color logo stays
 *             readable while we wait.
 *
 * On decode error we resolve to `true` (invert) — this is only hit
 * when the image itself fails to load, so the visible <img> would be
 * broken anyway; the class doesn't matter.
 */
function useLogoNeedsInversion(src: string | null | undefined): boolean | null {
  const [needsInvert, setNeedsInvert] = useState<boolean | null>(null);
  useEffect(() => {
    if (!src) { setNeedsInvert(null); return; }
    let cancelled = false;
    setNeedsInvert(null);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (cancelled) return;
      try {
        const w = 32, h = 32;
        const canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) { setNeedsInvert(true); return; }
        ctx.drawImage(img, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h).data;
        let lumSum = 0, count = 0;
        for (let i = 0; i < data.length; i += 4) {
          const alpha = data[i + 3];
          if (alpha < 16) continue; // skip transparent pixels
          // Rec. 709 luma approximation
          const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
          lumSum += lum; count++;
        }
        if (count === 0) { setNeedsInvert(true); return; }
        const avg = lumSum / count; // 0..255
        // Threshold tuned for "dark enough that it disappears on
        // #122B21". Anything under mid-grey gets inverted.
        setNeedsInvert(avg < 140);
      } catch {
        // Cross-origin taint or other failure — fall back to inverting
        // so the original dark-logo bug stays fixed.
        setNeedsInvert(true);
      }
    };
    img.onerror = () => { if (!cancelled) setNeedsInvert(true); };
    img.src = src;
    return () => { cancelled = true; };
  }, [src]);
  return needsInvert;
}

/**
 * Account menu — identity, settings, sign out.
 *
 * Settings used to be its own bare gear icon sitting between the Sidekick pill
 * and the mode toggle: a third control shape in a four-item cluster, with no
 * hit affordance and no relationship to its neighbours. Its contents are all
 * account-level (integrations, brand, team, roles), which is exactly what an
 * account menu is for, so the gear is gone and the items live here.
 */
function UserAvatarDropdown() {
  const { user, logout, hasPerm } = useAuth();
  const [location] = useLocation();
  if (!user) return null;

  const isActive = (path: string) => location === path;

  const initials = user.name
    ? user.name.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2)
    : user.email[0].toUpperCase();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          className="flex items-center gap-1.5 h-8 pl-1 pr-1.5 rounded-lg hover:bg-white/10 transition-colors duration-150 group"
          aria-label="Account menu"
        >
          {user.avatarUrl ? (
            <img src={user.avatarUrl} alt={user.name} className="h-6 w-6 rounded-full object-cover shrink-0" />
          ) : (
            <div className="h-6 w-6 rounded-full bg-white/15 text-white text-[10px] font-semibold flex items-center justify-center shrink-0">
              {initials}
            </div>
          )}
          <ChevronDown className="w-3 h-3 text-white/45 group-hover:text-white/80 transition-colors shrink-0" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56 p-1.5">
        <div className="px-2.5 py-2">
          <div className="text-sm font-semibold">{user.name}</div>
          <div className="text-xs text-muted-foreground truncate mt-0.5">{user.email}</div>
        </div>
        <DropdownMenuSeparator />
        <SettingsMenuItems hasPerm={hasPerm} user={user} isActive={isActive} />
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="gap-2.5 text-destructive focus:text-destructive rounded-md mx-0.5"
          onClick={async () => {
            await logout();
            window.location.reload();
          }}
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SettingsMenuItems({ hasPerm, user, isActive }: {
  hasPerm: (key: string) => boolean;
  user: { isAdmin?: boolean } | null;
  isActive: (path: string) => boolean;
}) {
  return (
    <>
        <DropdownMenuLabel className="text-[11px] font-medium tracking-wide uppercase text-muted-foreground px-2">
          Settings
        </DropdownMenuLabel>
        {/* Settings consolidation (Phase 1): all integrations (CRM, Slack,
            lead delivery) live under Settings → Integrations; the individual
            service pages are reached from its connection cards. */}
        {/* Personal, every member: connect your own Claude (Settings → Claude). */}
        <Link href="/settings/claude">
          <DropdownMenuItem className={`gap-2.5 cursor-pointer rounded-md mx-0.5 ${isActive("/settings/claude") ? "bg-accent" : ""}`} data-testid="menu-use-in-claude">
            <Plug className="w-4 h-4 text-muted-foreground" />
            <span>Use in Claude</span>
          </DropdownMenuItem>
        </Link>
        {/* Personal, every member: connect your own Gmail to send gift pages (Settings → Gmail). */}
        <Link href="/settings/gmail">
          <DropdownMenuItem className={`gap-2.5 cursor-pointer rounded-md mx-0.5 ${isActive("/settings/gmail") ? "bg-accent" : ""}`} data-testid="menu-send-from-gmail">
            <Mail className="w-4 h-4 text-muted-foreground" />
            <span>Send from Gmail</span>
          </DropdownMenuItem>
        </Link>
        {(hasPerm("settings") || user?.isAdmin) && (
          <Link href="/settings/integrations">
            <DropdownMenuItem className="gap-2.5 cursor-pointer rounded-md mx-0.5">
              <Plug className="w-4 h-4 text-muted-foreground" />
              <span>Integrations</span>
            </DropdownMenuItem>
          </Link>
        )}
        {hasPerm("brand") && (
          <Link href="/brand">
            <DropdownMenuItem className={`gap-2.5 cursor-pointer rounded-md mx-0.5 ${isActive("/brand") ? "bg-accent" : ""}`}>
              <Paintbrush className="w-4 h-4 text-muted-foreground" />
              <span>Brand Settings</span>
            </DropdownMenuItem>
          </Link>
        )}
        {((hasPerm("sales_campaigns") || hasPerm("sales_accounts")) || user?.isAdmin) && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-[11px] font-medium tracking-wide uppercase text-muted-foreground px-2">
              Sales Templates
            </DropdownMenuLabel>
            {(hasPerm("sales_campaigns") || user?.isAdmin) && (
              <Link href="/sales/one-pager-templates">
                <DropdownMenuItem className={`gap-2.5 cursor-pointer rounded-md mx-0.5 ${isActive("/sales/one-pager-templates") ? "bg-accent" : ""}`}>
                  <Wrench className="w-4 h-4 text-muted-foreground" />
                  <span>One-Pager Templates</span>
                </DropdownMenuItem>
              </Link>
            )}
          </>
        )}
        {(hasPerm("team") || user?.isAdmin) && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-[11px] font-medium tracking-wide uppercase text-muted-foreground px-2">
              Admin
            </DropdownMenuLabel>
            <Link href="/settings/team">
              <DropdownMenuItem className={`gap-2.5 cursor-pointer rounded-md mx-0.5 ${isActive("/settings/team") ? "bg-accent" : ""}`}>
                <Users className="w-4 h-4 text-muted-foreground" />
                <span>Team</span>
              </DropdownMenuItem>
            </Link>
          </>
        )}
        {(hasPerm("roles") || user?.isAdmin) && (
          <Link href="/settings/roles">
            <DropdownMenuItem className={`gap-2.5 cursor-pointer rounded-md mx-0.5 ${isActive("/settings/roles") ? "bg-accent" : ""}`}>
              <Shield className="w-4 h-4 text-muted-foreground" />
              <span>Roles</span>
            </DropdownMenuItem>
          </Link>
        )}
    </>
  );
}

interface NavItem {
  label: string;
  href: string;
  icon: React.ReactNode;
  permission?: string;
  matchFn?: (location: string) => boolean;
}

export function SalesTopNav() {
  const { brand } = useBrandConfig();
  const brandLogoUrl = brand.logoUrl ?? "";
  const brandName = brand.brandName ?? "";
  // One-pager is beta for non-Dandy tenants until they upload branded assets.
  // Detect Dandy via the server-authoritative `isDandy` flag (resolved from the
  // immutable tenant slug), NOT the editable `brandName` — renaming the
  // workspace to "Dandy" must not change the nav's Dandy-only labels/state.
  const isDandy = brand.isDandy === true;
  const brandLogoNeedsInvert = useLogoNeedsInversion(brandLogoUrl || null);
  const [location] = useLocation();
  const { hasPerm } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);

  // The assistant's action cards navigate — close the panel when they do.
  useEffect(() => {
    setAssistantOpen(false);
    setMobileMenuOpen(false);
  }, [location]);

  // Primary nav — always visible in the top bar
  const primaryNav: NavItem[] = [
    // Pages leads — it's the console's primary work product, so it gets the
    // first slot ahead of Accounts (Charlotte, Aug 2026; previously it sat
    // near the end of the row).
    {
      label: "Pages",
      href: "/sales/pages",
      icon: <Globe className="w-4 h-4" />,
      permission: "sales_accounts",
      matchFn: (loc) => loc === "/sales/pages" || loc === "/sales/microsites",
    },
    {
      label: "Accounts",
      href: "/sales/accounts",
      icon: <Building2 className="w-4 h-4" />,
      permission: "sales_accounts",
      matchFn: (loc) => loc === "/sales/accounts" || loc.startsWith("/sales/accounts/"),
    },
    {
      label: "Partnerships",
      href: "/sales/partnerships",
      icon: <DoorOpen className="w-4 h-4" />,
      permission: "sales_accounts",
      matchFn: (loc) => loc === "/sales/partnerships" || loc.startsWith("/sales/partnerships/"),
    },
    {
      label: "Activity",
      href: "/sales/signals",
      icon: <Activity className="w-4 h-4" />,
      permission: "sales_signals",
      matchFn: (loc) => loc === "/sales/signals",
    },
    {
      label: "Contacts",
      href: "/sales/contacts",
      icon: <Users className="w-4 h-4" />,
      permission: "sales_contacts",
      matchFn: (loc) => loc === "/sales/contacts" || loc.startsWith("/sales/contacts/"),
    },
    {
      label: "Campaigns",
      href: "/sales/campaigns",
      icon: <Megaphone className="w-4 h-4" />,
      permission: "sales_campaigns",
      matchFn: (loc) => loc === "/sales/campaigns" || loc.startsWith("/sales/campaigns"),
    },
  ];

  // "Create" — the things a rep reaches for occasionally, as opposed to the
  // places they live. Campaigns used to sit in here behind the ROI calculator;
  // it's one of the four jobs this console exists for, so it's in the bar now.
  const toolsNav: NavItem[] = [
    {
      label: "Draft Email",
      href: "/sales/draft-email",
      icon: <Mail className="w-4 h-4" />,
      permission: "sales_outreach",
      matchFn: (loc) => loc === "/sales/draft-email" || loc.startsWith("/sales/draft-email/"),
    },
    // Hidden when a tenant turns the calculator off in Brand Settings. It's
    // opt-OUT: the models (time recovered, rework avoided) apply to any
    // business now that the wording is configurable, so only a deliberate
    // "not for us" removes it.
    ...(isRoiCalculatorEnabled(
      (brand as { roiCalculator?: Parameters<typeof isRoiCalculatorEnabled>[0] }).roiCalculator,
      brand.isDandy === true,
    )
      ? [{
          label: "ROI Calculator",
          href: "/sales/roi-calculator",
          icon: <Calculator className="w-4 h-4" />,
          permission: "sales_accounts" as const,
          matchFn: (loc: string) => loc === "/sales/roi-calculator",
        }]
      : []),
    {
      label: "Gifting",
      href: "/sales/gifting",
      icon: <Gift className="w-4 h-4" />,
      permission: "sales_accounts",
      matchFn: (loc) => loc === "/sales/gifting",
    },
    {
      label: "Events",
      href: "/sales/events",
      icon: <CalendarDays className="w-4 h-4" />,
      permission: "sales_accounts",
      matchFn: (loc) => loc === "/sales/events" || loc.startsWith("/sales/events/"),
    },
    {
      label: isDandy ? "One-Pager" : "One-Pager (beta)",
      href: "/sales/one-pager",
      icon: <FileText className="w-4 h-4" />,
      permission: "sales_accounts",
      matchFn: (loc) => loc === "/sales/one-pager" || loc === "/sales/web-one-pager",
    },
    {
      label: "Template Library",
      href: "/sales/marketplace",
      icon: <LayoutTemplate className="w-4 h-4" />,
      permission: "sales_accounts",
      matchFn: (loc) => loc === "/sales/marketplace",
    },
    {
      label: "User Guide",
      href: "/sales/guide",
      icon: <BookOpen className="w-4 h-4" />,
      matchFn: (loc) => loc === "/sales/guide",
    },
  ];

  const visiblePrimaryNav = primaryNav.filter((item) => !item.permission || hasPerm(item.permission));
  const visibleToolsNav = toolsNav.filter((item) => !item.permission || hasPerm(item.permission));

  const isActive = (item: NavItem) => item.matchFn ? item.matchFn(location) : location === item.href;
  const isToolsActive = visibleToolsNav.some(isActive);

  return (
    <nav className="sticky top-0 z-50 w-full bg-[#122B21] shadow-[0_1px_3px_rgba(0,0,0,0.3),0_4px_12px_rgba(0,0,0,0.15)]">
      <div className="px-5 md:px-8 h-14 flex items-center gap-8">
        {/* Left: Logo and Title — links to dashboard */}
        <Link href="/sales">
          <div className="flex items-center gap-2.5 flex-shrink-0 cursor-pointer group">
            {brandLogoUrl ? (
              brandLogoNeedsInvert === true ? (
                // Detected as dark → force white so it reads on #122B21.
                <img
                  src={brandLogoUrl}
                  alt={brandName || "Logo"}
                  className="h-5 w-auto brightness-0 invert opacity-90 group-hover:opacity-100 transition-opacity"
                />
              ) : brandLogoNeedsInvert === false ? (
                // Detected as light/multi-color → render as-is, no
                // color-shifting (avoids washing out white logos).
                <img
                  src={brandLogoUrl}
                  alt={brandName || "Logo"}
                  className="h-5 w-auto opacity-90 group-hover:opacity-100 transition-opacity"
                />
              ) : (
                // Detection pending or unavailable (e.g. cross-origin
                // taint) → render on a subtle light chip so any logo
                // color stays readable without color-shifting.
                <span className="inline-flex items-center rounded-md bg-white/95 px-1.5 opacity-90 group-hover:opacity-100 transition-opacity">
                  <img
                    src={brandLogoUrl}
                    alt={brandName || "Logo"}
                    className="h-5 w-auto"
                  />
                </span>
              )
            ) : isDandy ? (
              // Dandy is the sole white-label exception — keep the Dandy
              // mark when the tenant hasn't uploaded a custom logo.
              <img
                src={dandyLogo}
                alt={brandName || "Dandy"}
                className="h-5 w-auto brightness-0 invert opacity-90 group-hover:opacity-100 transition-opacity"
              />
            ) : (
              // No uploaded logo (and not Dandy) → never borrow Dandy's
              // mark. Show the tenant's own name as a wordmark, falling
              // back to the neutral platform name when it isn't set yet.
              <span className="text-[15px] font-semibold tracking-tight text-white/90 group-hover:text-white transition-colors whitespace-nowrap">
                {brandName || "LP Studio"}
              </span>
            )}
            {/* `whitespace-nowrap`: at ~1280–1440px this wrapped to two stacked
                lines against a 56px bar, which is where the lockup started
                looking broken. Tracking eased off too — 0.18em pushed it wide
                enough to force that wrap in the first place. */}
            <div className="hidden xl:flex items-center gap-2">
              <div className="w-px h-3.5 bg-white/15" />
              <span className="text-[11px] font-semibold tracking-[0.12em] uppercase text-white/40 group-hover:text-white/60 transition-colors whitespace-nowrap">
                Sales Console
              </span>
            </div>
          </div>
        </Link>

        {/* Center: Nav Links (hidden on mobile) */}
        <div className="hidden lg:flex items-center gap-0.5 flex-1">
          {visiblePrimaryNav.map((item) => (
            <Link key={item.href} href={item.href}>
              {/* Inactive was white/50 against chrome that ran up to white/95,
                  so the primary navigation was the quietest thing on the bar.
                  Raised to /70, and the active state now actually reads. */}
              <button
                className={`relative flex items-center gap-2 h-8 px-3 rounded-lg transition-colors duration-150 whitespace-nowrap text-[13px] font-medium ${
                  isActive(item)
                    ? "text-white bg-white/15"
                    : "text-white/70 hover:text-white hover:bg-white/10"
                }`}
              >
                <span className={isActive(item) ? "opacity-100" : "opacity-60"}>{item.icon}</span>
                <span>{item.label}</span>
              </button>
            </Link>
          ))}

          {/* Separator */}
          {visibleToolsNav.length > 0 && (
            <div className="w-px h-5 bg-white/10 mx-1.5" />
          )}

          {/* Tools Dropdown */}
          {visibleToolsNav.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  className={`relative flex items-center gap-1.5 h-8 px-3 rounded-lg transition-colors duration-150 whitespace-nowrap text-[13px] font-medium ${
                    isToolsActive
                      ? "text-white bg-white/15"
                      : "text-white/70 hover:text-white hover:bg-white/10"
                  }`}
                >
                  <SquarePen className={`w-3.5 h-3.5 ${isToolsActive ? "opacity-100" : "opacity-60"}`} />
                  <span>Create</span>
                  <ChevronDown className="w-3 h-3 ml-0.5 opacity-50" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-56 p-1.5">
                <DropdownMenuLabel className="text-[11px] font-medium tracking-wide uppercase text-muted-foreground px-2">
                  Create
                </DropdownMenuLabel>
                {visibleToolsNav.map((item) => (
                  <Link key={item.href} href={item.href}>
                    <DropdownMenuItem className={`gap-2.5 cursor-pointer rounded-md mx-0.5 ${isActive(item) ? "bg-accent" : ""}`}>
                      <span className="text-muted-foreground">{item.icon}</span>
                      <span>{item.label}</span>
                    </DropdownMenuItem>
                  </Link>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        {/* Right: Sidekick, mode switch, account.
            Everything here is one 32px-tall, rounded-lg control. It used to be
            four different shapes — a bordered pill, a bare gear, a 200px
            segmented control and a round avatar chip — which read as four
            unrelated things and, because the mode switch was the brightest
            element on the bar, put the loudest emphasis on the control a rep
            touches least. The gear folded into the account menu, the mode
            switch shrank to its content, and the shared hover language now
            groups the rest. */}
        <div className="flex items-center gap-1 flex-shrink-0 ml-auto">
          {/* Sales assistant — same engine as the dashboard prompt box, reachable
              from every console page. Panel below; closes on navigation.
              Deliberately NOT brand-accent tinted: a dark tenant accent made
              accent-tinted text illegible on this dark nav — only the sparkle
              icon carries a fixed, always legible violet hint. */}
          <button
            onClick={() => setAssistantOpen((v) => !v)}
            className={`flex items-center gap-1.5 h-8 px-2.5 rounded-lg transition-colors duration-150 whitespace-nowrap text-[13px] font-medium ${
              assistantOpen
                ? "bg-white/15 text-white"
                : "text-white/70 hover:bg-white/10 hover:text-white"
            }`}
            aria-expanded={assistantOpen}
            aria-label="Sidekick — sales assistant"
          >
            <Sparkles className="w-3.5 h-3.5 text-violet-300" />
            <span className="hidden sm:inline">Sidekick</span>
          </button>

          <div className="hidden md:block w-[172px] ml-1">
            <ModeToggle onDark />
          </div>

          <div className="w-px h-5 bg-white/10 mx-1.5 hidden md:block" />
          <UserAvatarDropdown />

          {/* Mobile Menu Toggle */}
          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="lg:hidden flex items-center justify-center w-8 h-8 rounded-lg hover:bg-white/10 transition-colors duration-150 text-white/70 hover:text-white"
          >
            {mobileMenuOpen ? <X className="w-4.5 h-4.5" /> : <Menu className="w-4.5 h-4.5" />}
          </button>
        </div>
      </div>

      {/* Bottom accent line */}
      <div className="h-px bg-gradient-to-r from-transparent via-[rgb(var(--brand-accent-rgb)/0.2)] to-transparent" />

      {/* Assistant panel — anchored under the nav, right-aligned. The
          transparent backdrop closes it on outside click; navigation from an
          action card closes it via the location effect above. */}
      {assistantOpen && (
        <>
          <div
            className="fixed inset-0 z-40"
            aria-hidden
            onClick={() => setAssistantOpen(false)}
          />
          <div className="absolute right-4 top-full mt-2 z-50 w-[560px] max-w-[calc(100vw-2rem)] shadow-2xl rounded-2xl">
            <SalesAssistantBar />
          </div>
        </>
      )}

      {/* Mobile Menu */}
      {mobileMenuOpen && (
        <div className="lg:hidden bg-[#122B21]/98 backdrop-blur-md px-5 py-5 space-y-1 border-t border-white/5">
          {visiblePrimaryNav.map((item) => (
            <Link key={item.href} href={item.href}>
              <button
                onClick={() => setMobileMenuOpen(false)}
                className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-lg transition-all duration-200 text-[13px] font-medium ${
                  isActive(item)
                    ? "bg-white/10 text-white"
                    : "text-white/50 hover:text-white/80 hover:bg-white/5"
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            </Link>
          ))}

          {visibleToolsNav.length > 0 && (
            <>
              <div className="pt-3 mt-2 border-t border-white/8">
                <span className="px-4 py-1 text-[10px] font-semibold tracking-[0.15em] uppercase text-white/25">Create</span>
              </div>
              {visibleToolsNav.map((item) => (
                <Link key={item.href} href={item.href}>
                  <button
                    onClick={() => setMobileMenuOpen(false)}
                    className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-lg transition-all duration-200 text-[13px] font-medium ${
                      isActive(item)
                        ? "bg-white/10 text-white"
                        : "text-white/50 hover:text-white/80 hover:bg-white/5"
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                </Link>
              ))}
            </>
          )}

          <div className="pt-3 border-t border-white/8">
            <div className="flex justify-center py-2">
              <ModeToggle onDark />
            </div>
          </div>
        </div>
      )}
    </nav>
  );
}

export function SalesLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="sales-console min-h-screen w-full bg-gradient-to-b from-background to-background/95 selection:bg-primary/20 flex flex-col">
      <SalesTopNav />
      {/*
        NOTE: do NOT add `overflow-auto` (or `flex-1` height-trapping) to <main>.
        The sticky top-nav sticks to the viewport on its own, so we let the
        <body> scroll naturally. A previous version used
        `<main className="flex-1 overflow-auto">` inside this `min-h-screen`
        flex column, which trapped wheel events on main but never engaged
        an internal scrollbar — long pages like the expanded Account
        Briefing on /sales/accounts/:id became completely unscrollable.
      */}
      <main className="flex-1 px-5 py-6 md:px-8 md:py-8 lg:px-10 lg:py-10">
        <div className="max-w-[1200px] mx-auto w-full">{children}</div>
      </main>
    </div>
  );
}
