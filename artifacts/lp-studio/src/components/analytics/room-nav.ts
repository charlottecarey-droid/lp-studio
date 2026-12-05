/**
 * The hub page's one list of sections, and the search over every setting.
 *
 * Everything a rep does to a hub is reached from this list: the work waiting,
 * what the customer sees, who can get in, the rollout, and what runs by itself.
 * Pure, so the order, the old addresses and the search can be tested.
 */

export type HubView =
  | "todo"
  | "requests"
  | "engagement"
  | "sections"
  | "cover"
  | "overview"
  | "goals"
  | "plan"
  | "marketing"
  | "kit"
  | "practices"
  | "calendar"
  | "feed"
  | "team"
  | "access"
  | "invites"
  | "gifts"
  | "stage"
  | "digest"
  | "notify"
  | "connections"
  | "hub";

export interface HubNavGroup {
  title: string;
  items: { key: HubView; label: string }[];
}

/** The list, in the order it is shown. `kitLabel` is "Launch kit" during the rollout and "Marketing files" after it. */
export function hubNav(kitLabel = "Launch kit"): HubNavGroup[] {
  return [
    {
      title: "Work",
      items: [
        { key: "todo", label: "To do" },
        { key: "requests", label: "Requests and files" },
        { key: "engagement", label: "Engagement" },
      ],
    },
    {
      title: "What the customer sees",
      items: [
        { key: "sections", label: "Sections and order" },
        { key: "cover", label: "Cover and branding" },
        { key: "overview", label: "Overview" },
        { key: "goals", label: "Goals" },
        { key: "plan", label: "Action plan" },
        { key: "marketing", label: "Marketing plan" },
        { key: "kit", label: kitLabel },
        { key: "practices", label: "Practices" },
        { key: "calendar", label: "Calendar and minutes" },
        { key: "feed", label: "News Feed" },
        { key: "team", label: "Team" },
      ],
    },
    {
      title: "People",
      items: [
        { key: "access", label: "Access" },
        { key: "invites", label: "Invites" },
        { key: "gifts", label: "Welcome gifts" },
      ],
    },
    { title: "Rollout", items: [{ key: "stage", label: "Stage, dates and waves" }] },
    {
      title: "Automation",
      items: [
        { key: "digest", label: "Weekly digest" },
        { key: "notify", label: "Notifications" },
        { key: "connections", label: "Connections" },
      ],
    },
    { title: "Hub", items: [{ key: "hub", label: "Publish and archive" }] },
  ];
}

export const HUB_VIEWS: HubView[] = hubNav().flatMap((g) => g.items.map((i) => i.key));

export const isHubView = (v: unknown): v is HubView => typeof v === "string" && (HUB_VIEWS as string[]).includes(v);

/** Sections wide enough to need the whole page (tables, lists of files); the rest read better as a narrow column. */
export const WIDE_VIEWS = new Set<HubView>(["todo", "requests", "engagement", "plan", "marketing", "kit", "practices", "calendar"]);

/** Sections that show the rollout numbers above them. */
export const ROLLOUT_VIEWS = new Set<HubView>(["todo", "practices", "stage"]);

/**
 * Where an old address lands. The page used to have tabs (`?tab=`) and, inside
 * Settings, sections (`?section=`); bookmarks, Slack messages and the list
 * still carry those.
 */
export function hubViewFrom(tab: string | null | undefined, section?: string | null): HubView {
  switch (tab) {
    case "performance":
      return "engagement";
    case "kit":
      return "kit";
    case "practices":
      return "practices";
    case "calendar":
      return "calendar";
    case "goals":
      return "goals";
    case "settings":
      switch (section) {
        case "team":
          return "team";
        case "access":
          return "access";
        case "invite":
          return "invites";
        case "goals":
          return "goals";
        case "plan":
          return "plan";
        case "stage":
          return "stage";
        case "overview":
          return "overview";
        case "digest":
          return "digest";
        case "notify":
          return "notify";
        default:
          return "cover";
      }
    default:
      return "todo";
  }
}

/** Where a setup step is done. */
export function hubViewForSetup(where: string): HubView {
  switch (where) {
    case "account":
      return "cover";
    case "team":
      return "team";
    case "notify":
      return "notify";
    case "invite":
      return "invites";
    case "kit":
    case "signup":
      return "kit";
    case "publish":
      return "hub";
    default:
      return "todo";
  }
}

export interface HubSearchEntry {
  view: HubView;
  /** What the rep reads in the results, and the words looked for on the page to scroll to. */
  label: string;
  /** Other words a rep might type for it. */
  words?: string;
}

/**
 * Every setting and action on the page, by the label it carries there. Keep a
 * label identical to the one on screen: picking a result scrolls to the first
 * element that starts with it.
 */
export const HUB_SEARCH: HubSearchEntry[] = [
  // Work
  { view: "todo", label: "Setup checklist", words: "finish before you share steps left" },
  { view: "todo", label: "Asking for access", words: "access request allow decline" },
  { view: "todo", label: "Waiting on the customer", words: "send a reminder nudge" },
  { view: "todo", label: "Suggested next moves", words: "plays ideas welcome kits ask marketing" },
  { view: "requests", label: "Requests from the customer", words: "request reply status owner due asana" },
  { view: "requests", label: "Files from the customer", words: "uploads roster practice list download compare with practices delete" },
  { view: "requests", label: "Finished requests", words: "done closed" },
  { view: "engagement", label: "How they’re using the hub", words: "visits people time views who visited download summary pdf" },
  { view: "engagement", label: "Files and links they opened", words: "asset views downloads opened" },
  { view: "engagement", label: "Steps they have completed", words: "tasks done reopen" },
  { view: "engagement", label: "What your team has done", words: "activity log history audit" },
  // What the customer sees
  { view: "cover", label: "Customer name", words: "account partner dso name" },
  { view: "cover", label: "Short name", words: "abbreviation" },
  { view: "cover", label: "What they call a location", words: "offices practices noun wording" },
  { view: "cover", label: "What they call regional managers", words: "rdo rd regional directors noun wording" },
  { view: "cover", label: "Customer logo", words: "logo upload white colours colors" },
  { view: "cover", label: "Customer logo size", words: "logo scale bigger smaller" },
  { view: "cover", label: "Your logo size", words: "brand logo scale" },
  { view: "cover", label: "Headline", words: "cover title hero" },
  { view: "cover", label: "Small label above the headline", words: "eyebrow kicker" },
  { view: "cover", label: "Cover photo", words: "hero image picture" },
  { view: "cover", label: "Cover style", words: "fading photo card full-bleed light" },
  { view: "cover", label: "Look of the whole hub", words: "classic polished theme design" },
  { view: "cover", label: "Top-bar button", words: "schedule booking link chili piper form video cta button text" },
  { view: "sections", label: "Sections and order", words: "modules tabs menu show hide reorder move up down navigation" },
  { view: "overview", label: "Your own sections", words: "video pinned note important links resources add section saved note" },
  { view: "overview", label: "Onboarding checklist", words: "setup steps welcome checklist upload mark done customer tasks" },
  { view: "overview", label: "Rollout phases", words: "track days 1-30 phase timeline" },
  { view: "marketing", label: "Programs", words: "marketing programs groups choices include not now options lunch and learn" },
  { view: "kit", label: "Kit items", words: "assets copy text pdf video image icon add asset title description" },
  { view: "calendar", label: "Events you add", words: "event meeting training kickoff day 30 60 90 checkpoint date" },
  { view: "calendar", label: "Meeting notes", words: "minutes decisions action items summary recording notes link" },
  { view: "overview", label: "Overview sections", words: "show hide progress next steps coming up overdue orders at a glance" },
  { view: "goals", label: "Goals", words: "target success metric agree" },
  { view: "goals", label: "Ask the customer to agree to these goals", words: "agreement" },
  { view: "goals", label: "Show the Goals section in the hub", words: "hide goals" },
  { view: "plan", label: "Action plan", words: "mutual action plan map steps phases milestones owner checkpoint" },
  { view: "plan", label: "Upload your MAP", words: "import template download csv xlsx" },
  { view: "marketing", label: "Marketing plan", words: "programs send to marketing asana queue" },
  { view: "kit", label: "Launch assets", words: "one-pager social graphic media kit create upload your own" },
  { view: "kit", label: "Marketing assets", words: "one-pager social graphic media kit create upload your own" },
  { view: "kit", label: "Important links", words: "link add upload a file hide" },
  { view: "kit", label: "Standard files", words: "guides welcome guide success guide" },
  { view: "kit", label: "Practice microsite", words: "sign-up page signup landing page" },
  { view: "practices", label: "Practices", words: "locations offices scorecard stage wave search welcome kits" },
  { view: "practices", label: "Where this list comes from", words: "google sheet salesforce paste upload csv xlsx import sync" },
  { view: "practices", label: "Remove all practices", words: "delete clear" },
  { view: "calendar", label: "Calendar and minutes", words: "google calendar connect meetings minutes drafts review publish" },
  { view: "feed", label: "News Feed posts", words: "wins post update headline" },
  { view: "feed", label: "News Feed photo", words: "picture overview" },
  { view: "overview", label: "News Feed highlight", words: "overview show hide feed" },
  { view: "team", label: "Team", words: "people members group role photo booking link sales reps library contacts csv" },
  { view: "team", label: "People the customer added", words: "contacts" },
  // People
  { view: "access", label: "Everyone at these email domains", words: "domain allowed who has access" },
  { view: "access", label: "Or allow one person", words: "email allow add person" },
  { view: "access", label: "Ask for a work email first", words: "gate require email" },
  { view: "access", label: "Show the practice map to everyone", words: "map visibility" },
  { view: "invites", label: "Invite the customer’s team", words: "invite email personal link contacts" },
  { view: "gifts", label: "Offer welcome gifts on this hub", words: "gift welcome kit" },
  // Rollout
  { view: "stage", label: "Stage", words: "rollout expansion move" },
  { view: "stage", label: "Kickoff date", words: "start date day count" },
  { view: "stage", label: "Rollout length (days)", words: "90 days extend" },
  { view: "stage", label: "Timeline the customer sees", words: "timeline view" },
  { view: "stage", label: "Waves", words: "wave starts target date" },
  // Automation
  { view: "digest", label: "Weekly digest", words: "monday email customer emails preview send now" },
  { view: "notify", label: "Tell us about activity in this hub by", words: "notifications slack email account owner" },
  { view: "notify", label: "Slack channel", words: "channel post" },
  { view: "notify", label: "Post in Slack when the customer visits", words: "visit alert" },
  { view: "connections", label: "Salesforce account ID", words: "sfdc crm account id" },
  { view: "connections", label: "Asana project ID", words: "asana project marketing requests" },
  { view: "connections", label: "Who to mention for RevOps", words: "revops slack mention" },
  { view: "connections", label: "This account doesn’t allow direct outreach to its practices", words: "outreach dpo welcome kits blocked" },
  // Hub
  { view: "hub", label: "Publish", words: "go live unpublish draft share copy link" },
  { view: "hub", label: "Archive this hub", words: "retire delete remove" },
];

const fold = (s: string) => s.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/**
 * What matches a search, best first: a label that starts with the words, then a
 * label that holds them, then the other words. Only sections this hub has.
 */
export function searchHub(query: string, available: (view: HubView) => boolean, navLabel: (view: HubView) => string, limit = 12): (HubSearchEntry & { section: string })[] {
  const terms = fold(query).split(" ").filter(Boolean);
  if (terms.length === 0) return [];
  const scored: { e: HubSearchEntry; section: string; score: number }[] = [];
  const seen = new Set<string>();
  const consider = (e: HubSearchEntry) => {
    if (!available(e.view)) return;
    const section = navLabel(e.view);
    const label = fold(e.label);
    const all = `${label} ${fold(e.words ?? "")} ${fold(section)}`;
    if (!terms.every((t) => all.split(" ").some((w) => w.startsWith(t)))) return;
    const id = `${e.view}:${label}`;
    if (seen.has(id)) return;
    seen.add(id);
    const joined = terms.join(" ");
    const score = label.startsWith(joined) ? 0 : terms.every((t) => label.split(" ").some((w) => w.startsWith(t))) ? 1 : 2;
    scored.push({ e, section, score });
  };
  // The sections themselves are results too.
  for (const v of HUB_VIEWS) consider({ view: v, label: navLabel(v) });
  for (const e of HUB_SEARCH) consider(e);
  return scored.sort((a, b) => a.score - b.score).slice(0, limit).map(({ e, section }) => ({ ...e, section }));
}
