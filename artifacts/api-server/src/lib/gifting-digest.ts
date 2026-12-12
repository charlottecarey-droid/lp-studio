/**
 * Daily holiday-gifting summary for Slack (Nov 2026) — pure builder.
 * The poller (lib/giftingDigestPoller.ts) gathers the numbers; this turns them
 * into Block Kit, leaving out empty sections, and returns null on a day with no
 * activity so the channel isn't spammed with zeros.
 */
import type { GiftTierKey } from "./gift-sheet-status";

export interface DigestInput {
  now: Date;
  /** Claims in the window, by tier (fallback swag counts as swag). */
  claimedInWindow: Record<GiftTierKey, number>;
  pagesInWindow: number;
  /** Rep-to-rep moves and new posts in the window (activity, not shown as numbers). */
  exchangeActivity: number;
  /** Campaign to date per tier: claimed of ordered. */
  totals: Record<GiftTierKey, { claimed: number; ordered: number }>;
  offers: Array<{ name: string; tier: GiftTierKey; remaining: number }>;
  requests: Array<{ name: string; tier: GiftTierKey; remaining: number }>;
  mostClaimed: Array<{ name: string; claimed: number }>;
  bestRate: Array<{ name: string; rate: number }>;
  /** Gifts at or under 10% of stock (0 = sold out). */
  runningLow: Array<{ name: string; left: number }>;
  appUrl: string;
  timeZone?: string;
}

const LABEL: Record<GiftTierKey, string> = { premium: "Premium", mid: "Mid-value", swag: "Swag" };
const TIERS: GiftTierKey[] = ["premium", "mid", "swag"];

/** Gifts at or under 10% of their ordered quantity (always including sold out), lowest first. */
export function runningLowGifts(gifts: Array<{ name: string; ordered: number; claimed: number }>): Array<{ name: string; left: number }> {
  return gifts
    .filter((g) => g.ordered > 0 && g.ordered - g.claimed <= Math.max(0, Math.floor(g.ordered * 0.1)))
    .map((g) => ({ name: g.name, left: Math.max(0, g.ordered - g.claimed) }))
    .sort((a, b) => a.left - b.left || a.name.localeCompare(b.name));
}

function groupByPerson(rows: Array<{ name: string; tier: GiftTierKey; remaining: number }>): string {
  return rows.slice(0, 6).map((r) => `${r.remaining} ${LABEL[r.tier]} (${r.name})`).join(", ") + (rows.length > 6 ? ` and ${rows.length - 6} more` : "");
}

export function buildGiftingDigest(d: DigestInput, opts: { force?: boolean } = {}): { text: string; blocks: unknown[] } | null {
  const claimedToday = TIERS.reduce((n, t) => n + d.claimedInWindow[t], 0);
  if (!opts.force && claimedToday + d.pagesInWindow + d.exchangeActivity === 0) return null;

  const date = new Intl.DateTimeFormat("en-US", { timeZone: d.timeZone ?? "America/Chicago", weekday: "short", month: "short", day: "numeric" }).format(d.now);
  const lines: string[] = [];
  const since: string[] = [];
  if (claimedToday) {
    const parts = TIERS.filter((t) => d.claimedInWindow[t]).map((t) => `${d.claimedInWindow[t]} ${LABEL[t]}`);
    since.push(`${claimedToday} gift${claimedToday === 1 ? "" : "s"} claimed (${parts.join(", ")})`);
  }
  if (d.pagesInWindow) since.push(`${d.pagesInWindow} new gift page${d.pagesInWindow === 1 ? "" : "s"} sent`);
  lines.push(since.length ? `*Since the last update:* ${since.join(" · ")}` : "*Since the last update:* no new claims or pages");

  const total = TIERS.reduce((n, t) => n + d.totals[t].claimed, 0);
  const ordered = TIERS.reduce((n, t) => n + d.totals[t].ordered, 0);
  if (ordered) lines.push(`*Campaign so far:* ${total} of ${ordered} claimed · ${TIERS.map((t) => `${LABEL[t]} ${d.totals[t].claimed}/${d.totals[t].ordered}`).join(" · ")}`);
  if (d.offers.length) lines.push(`*Up for grabs:* ${groupByPerson(d.offers)}`);
  if (d.requests.length) lines.push(`*Reps hunting:* ${groupByPerson(d.requests)}`);
  if (d.mostClaimed.length) lines.push(`:trophy: *Most claimed:* ${d.mostClaimed.slice(0, 3).map((r) => `${r.name} ${r.claimed}`).join(" · ")}`);
  if (d.bestRate.length) lines.push(`:dart: *Best claim rate:* ${d.bestRate.slice(0, 3).map((r) => `${r.name} ${Math.round(r.rate * 100)}%`).join(" · ")}`);
  if (d.runningLow.length) lines.push(`:warning: *Running low:* ${d.runningLow.slice(0, 5).map((g) => (g.left ? `${g.name} (${g.left} left)` : `${g.name} (sold out)`)).join(", ")}`);

  const title = `:gift: Holiday gifting, ${date}`;
  return {
    text: `${title}: ${claimedToday} gifts claimed since the last update`,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: `*${title}*` } },
      { type: "section", text: { type: "mrkdwn", text: lines.join("\n") } },
      { type: "actions", elements: [{ type: "button", text: { type: "plain_text", text: "Open the gift exchange" }, url: d.appUrl }] },
    ],
  };
}

/** Chicago-time pieces for scheduling: YYYY-MM-DD, hour 0–23, and weekday 0 (Sun)–6. */
export function zonedClock(now: Date, timeZone = "America/Chicago"): { date: string; hour: number; weekday: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(now).map((p) => [p.type, p.value]));
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), weekday };
}

/** Due when it's a weekday, at or past the configured hour, and not yet sent today (Chicago time). */
export function digestDue(now: Date, cfg: { enabled?: boolean; channelId?: string; hour?: number; lastSentDate?: string }): boolean {
  if (!cfg.enabled || !cfg.channelId) return false;
  const c = zonedClock(now);
  if (c.weekday === 0 || c.weekday === 6) return false;
  return c.hour >= (Number.isInteger(cfg.hour) ? cfg.hour! : 9) && cfg.lastSentDate !== c.date;
}

export interface GiftingDigestSettings {
  /** The weekday summary. */
  enabled: boolean; channelId: string; hour: number; lastSentDate?: string; lastSentAt?: string;
  /** Post each gift claim to the channel as it happens. On unless switched off. */
  live: boolean;
  /** Post when the gifting sheet breaks or recovers, claims are missing from it, or a gift runs low / sells out. On unless switched off. */
  alerts: boolean;
}

/** Settings from slack_connections.metadata.giftingDigest, with defaults (off, 9am). */
export function readDigestSettings(metadata: unknown): GiftingDigestSettings {
  const g = ((metadata ?? {}) as { giftingDigest?: Partial<GiftingDigestSettings> }).giftingDigest ?? {};
  const hour = Number(g.hour);
  return {
    enabled: g.enabled === true,
    channelId: typeof g.channelId === "string" ? g.channelId.trim() : "",
    hour: Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : 9,
    lastSentDate: typeof g.lastSentDate === "string" ? g.lastSentDate : undefined,
    lastSentAt: typeof g.lastSentAt === "string" ? g.lastSentAt : undefined,
    live: g.live !== false,
    alerts: g.alerts !== false,
  };
}

/** Validates a settings PATCH: channel ids look like C…/G…, hour 0–23. */
export function parseDigestSettingsPatch(body: unknown): Partial<GiftingDigestSettings> | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const out: Partial<GiftingDigestSettings> = {};
  if (b.enabled !== undefined) out.enabled = b.enabled === true;
  if (b.live !== undefined) out.live = b.live === true;
  if (b.alerts !== undefined) out.alerts = b.alerts === true;
  if (b.channelId !== undefined) {
    const id = String(b.channelId).trim();
    if (id && !/^[CG][A-Z0-9]{6,}$/.test(id)) return { error: "That doesn't look like a Slack channel ID (it starts with C, e.g. C0CLLP00TRV)." };
    out.channelId = id;
  }
  if (b.hour !== undefined) {
    const h = Number(b.hour);
    if (!Number.isInteger(h) || h < 0 || h > 23) return { error: "Hour must be 0–23." };
    out.hour = h;
  }
  return out;
}

// ─── Live updates and alerts (same channel as the summary) ─────────────────

/** Text from a public form, safe inside Slack mrkdwn: no mentions, links or formatting from what someone typed. */
export function slackText(v: unknown, max = 120): string {
  const s = String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/[*_~`]/g, "");
}

export interface GiftClaimUpdate { gift: string; recipient: string; organization: string; rep: string; pageTitle: string; fallback?: boolean; appUrl: string }

/** One line per claim: who claimed what, and whose page it was. No address or email. */
export function buildGiftClaimUpdate(c: GiftClaimUpdate): { text: string; blocks: unknown[] } {
  const who = slackText(c.recipient) || "Someone";
  const org = slackText(c.organization);
  const rep = slackText(c.rep);
  const gift = slackText(c.gift) || "a gift";
  const line = `:gift: *${who}*${org ? ` (${org})` : ""} claimed *${gift}*${c.fallback ? " (fallback gift)" : ""}${rep ? ` · ${rep}'s page` : ""}`;
  const page = slackText(c.pageTitle);
  return {
    text: `${who} claimed ${gift}`,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: line } },
      ...(page ? [{ type: "context", elements: [{ type: "mrkdwn", text: `${page} · <${c.appUrl}|Open gifting>` }] }] : []),
    ],
  };
}

/** What the alert check last told the channel, kept on the Slack connection so nothing is said twice. */
export interface GiftAlertState { problems: string[]; low: Record<string, "low" | "out"> }

export function readAlertState(metadata: unknown): GiftAlertState {
  const a = (((metadata ?? {}) as { giftingDigest?: { alertState?: Partial<GiftAlertState> } }).giftingDigest?.alertState ?? {}) as Partial<GiftAlertState>;
  const low: GiftAlertState["low"] = {};
  if (a.low && typeof a.low === "object") for (const [k, v] of Object.entries(a.low)) if (v === "low" || v === "out") low[k] = v;
  return { problems: Array.isArray(a.problems) ? a.problems.filter((p): p is string => typeof p === "string") : [], low };
}

export interface GiftAlertInput { problems: string[]; backup: string[]; low: Array<{ name: string; left: number }>; appUrl: string }

/**
 * Compare what's wrong now with what the channel was last told. Returns the
 * messages to post (none when nothing changed) and the state to remember:
 *  - the sheet's problems changed → the new list, or "working again" when it's empty;
 *  - a gift newly running low, or newly sold out → one line each (once per stage).
 */
export function giftAlertsDue(prev: GiftAlertState, now: GiftAlertInput): { messages: Array<{ text: string; blocks: unknown[] }>; next: GiftAlertState } {
  const messages: Array<{ text: string; blocks: unknown[] }> = [];
  const problems = [...now.problems].sort();
  const button = { type: "actions", elements: [{ type: "button", text: { type: "plain_text", text: "Open gifting" }, url: now.appUrl }] };
  if (JSON.stringify(problems) !== JSON.stringify([...prev.problems].sort())) {
    if (problems.length) {
      const lines = now.problems.map((p) => `• ${slackText(p, 400)}`);
      if (now.backup.length) lines.push(`_Meanwhile LP Studio is using ${now.backup.map((b) => slackText(b, 200)).join("; ")}._`);
      messages.push({
        text: `Gifting sheet needs attention: ${now.problems[0]}`,
        blocks: [{ type: "section", text: { type: "mrkdwn", text: `:rotating_light: *The gifting sheet needs attention*\n${lines.join("\n")}` } }, button],
      });
    } else {
      messages.push({ text: "The gifting sheet is working again.", blocks: [{ type: "section", text: { type: "mrkdwn", text: ":white_check_mark: *The gifting sheet is working again.*" } }] });
    }
  }
  const low: GiftAlertState["low"] = {};
  const news: string[] = [];
  for (const g of now.low) {
    const stage = g.left <= 0 ? "out" : "low";
    low[g.name] = stage;
    if (prev.low[g.name] === stage || (stage === "low" && prev.low[g.name] === "out")) continue;
    news.push(stage === "out" ? `*${slackText(g.name)}* is sold out` : `*${slackText(g.name)}* is running low (${g.left} left)`);
  }
  if (news.length) messages.push({ text: `Gift stock: ${news.join("; ").replace(/\*/g, "")}`, blocks: [{ type: "section", text: { type: "mrkdwn", text: `:warning: ${news.join("\n:warning: ")}` } }] });
  return { messages, next: { problems, low } };
}

/** A claim that was saved in LP Studio but didn't reach the sheet. */
export function buildSheetWriteFailedAlert(pageTitle: string, reason: string, appUrl: string): { text: string; blocks: unknown[] } {
  const text = `A gift claim${pageTitle ? ` on "${slackText(pageTitle)}"` : ""} was saved in LP Studio but couldn't be written to the gifting sheet${reason ? `: ${slackText(reason, 300)}` : "."}`;
  return {
    text,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: `:rotating_light: ${text}\nThe claim is safe. Use *My gift pages → All gift claims → Update gifting sheet* to add it.` } },
      { type: "actions", elements: [{ type: "button", text: { type: "plain_text", text: "Open gifting" }, url: appUrl }] },
    ],
  };
}

/**
 * Plain-English reason Slack refused a post, from the error slackService
 * throws ("Slack API error on chat.postMessage: not_in_channel"). Null when
 * the error isn't a Slack refusal.
 */
export function describeSlackPostError(err: unknown): string | null {
  const msg = String((err as { message?: unknown } | null)?.message ?? err ?? "");
  const code = /Slack API error on [\w.]+: ([\w-]+)/.exec(msg)?.[1];
  if (!code) return /rate limit/i.test(msg) ? "Slack is rate-limiting LP Studio right now. Try again in a minute." : null;
  switch (code) {
    case "not_in_channel": return "The LP Studio app isn't in that channel. Type /invite @LP Studio in the channel, then send again.";
    case "channel_not_found": return "Slack can't find that channel from the workspace LP Studio is connected to. Check the channel ID; if the channel belongs to another workspace, share it with this one (Slack Connect) and invite the LP Studio app.";
    case "is_archived": return "That channel is archived. Pick another channel.";
    case "restricted_action": case "restricted_action_read_only_channel": case "restricted_action_non_threadable_channel":
      return "That channel's settings don't let the LP Studio app post there. Ask a channel admin to allow apps to post.";
    case "invalid_auth": case "token_revoked": case "token_expired": case "account_inactive": case "not_authed":
      return "Slack no longer accepts LP Studio's connection. Disconnect and connect Slack again.";
    case "missing_scope": return "The LP Studio Slack app is missing a permission it needs to post. Disconnect and connect Slack again to grant it.";
    default: return `Slack refused the message (${code}).`;
  }
}
