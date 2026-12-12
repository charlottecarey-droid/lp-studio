import { useState, useEffect, useRef, useCallback } from "react";
import { DraftLinkPanel, GmailDraftButton, GmailSendButton, copyDraftBody, researchSummary, useDraftLink, waitForSavedBrief, useNoGoogleConnection, type DraftLink } from "@/components/sales/DraftEmailSend";
import { buildMailtoUrl } from "@/lib/email-preview";
import { AlertTriangle, Mail } from "lucide-react";
import { X, Copy, Check, Loader2, Sparkles, Globe, ChevronDown, ChevronUp, ExternalLink, FileText } from "lucide-react";

const API_BASE = "/api";

interface Contact {
  id: number;
  firstName: string;
  lastName: string;
  title?: string | null;
  email?: string | null;
}

interface Props {
  contact: Contact;
  accountId: number;
  accountName: string;
  onClose: () => void;
}

interface ResearchText {
  person: string;
  linkedin: string;
  company: string;
  site: string;
}

export default function DraftEmailModal({ contact, accountId, accountName, onClose }: Props) {
  const [loading, setLoading] = useState(true);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [initialLink, setInitialLink] = useState<DraftLink | null>(null);
  const [linkOrigin, setLinkOrigin] = useState("");
  const [cleanAccountName, setCleanAccountName] = useState("");
  const [titleUpdate, setTitleUpdate] = useState<string | null>(null);
  const [draftKey, setDraftKey] = useState(0);
  const noGoogle = useNoGoogleConnection();
  const [researchUsed, setResearchUsed] = useState(false);
  const [sources, setSources] = useState<string[]>([]);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [copiedSubject, setCopiedSubject] = useState(false);
  const [copiedFull, setCopiedFull] = useState(false);
  const [error, setError] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Contact brief state
  const [hookSource, setHookSource] = useState<string | null>(null);
  const [personalization, setPersonalization] = useState<string | null>(null);
  const [researchText, setResearchText] = useState<ResearchText | null>(null);
  const [briefLoading, setBriefLoading] = useState(false);
  const [brief, setBrief] = useState("");
  const [briefError, setBriefError] = useState("");
  const [briefOpen, setBriefOpen] = useState(false);

  const fullName = [contact.firstName, contact.lastName].filter(Boolean).join(" ");

  useEffect(() => {
    let cancelled = false;
    async function generate() {
      setLoading(true);
      setError("");
      const startedAt = Date.now();
      try {
        const res = await fetch(`${API_BASE}/sales/draft-email`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contactId: contact.id, accountId }),
        });
        if (cancelled) return;
        if (!res.ok) {
          const d = await res.json().catch(() => ({})) as { error?: string };
          throw new Error(d.error ?? "Failed to generate email");
        }
        const data = await res.json() as {
          subject?: string;
          body?: string;
          micrositeUrl?: string | null;
          micrositeHotlinkId?: number | null;
          micrositePageId?: number | null;
          linkOrigin?: string;
          accountName?: string;
          titleUpdate?: string | null;
          brief?: string | null;
          briefPending?: boolean;
          researchUsed?: boolean;
          sources?: string[];
          hookSource?: string | null;
          personalization?: string | null;
          researchText?: ResearchText;
        };
        setSubject(data.subject ?? "");
        setBody(data.body ?? "");
        setInitialLink(data.micrositeUrl && data.micrositeHotlinkId && data.micrositePageId
          ? { url: data.micrositeUrl, hotlinkId: data.micrositeHotlinkId, pageId: data.micrositePageId }
          : null);
        setLinkOrigin(data.linkOrigin ?? "");
        setCleanAccountName(data.accountName ?? "");
        setTitleUpdate(data.titleUpdate ?? null);
        // The brief is written alongside the email; if it wasn't done yet, pick up the saved copy.
        if (data.brief) {
          setBrief(data.brief);
        } else if (data.briefPending) {
          setBriefLoading(true);
          void waitForSavedBrief(contact.id, startedAt, () => cancelled).then((text) => {
            if (cancelled) return;
            if (text) setBrief(text);
            setBriefLoading(false);
          });
        }
        setDraftKey((k) => k + 1);
        setResearchUsed(!!data.researchUsed);
        setSources(data.sources ?? []);
        setHookSource(data.hookSource ?? null);
        setPersonalization(data.personalization ?? null);
        setResearchText(data.researchText ?? null);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Error generating email");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    generate();
    return () => { cancelled = true; };
  }, [contact.id, accountId]);

  async function generateBrief() {
    if (briefLoading) return;
    setBriefLoading(true);
    setBriefError("");
    setBrief("");
    setBriefOpen(true);
    try {
      const res = await fetch(`${API_BASE}/sales/person-brief`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contactId: contact.id, accountId, researchText }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({})) as { error?: string };
        throw new Error(d.error ?? "Failed to generate brief");
      }
      const data = await res.json() as { brief?: string };
      setBrief(data.brief ?? "");
    } catch (err) {
      setBriefError(err instanceof Error ? err.message : "Error generating brief");
    } finally {
      setBriefLoading(false);
    }
  }

  function copySubject() {
    navigator.clipboard.writeText(subject);
    setCopiedSubject(true);
    setTimeout(() => setCopiedSubject(false), 1800);
  }

  // Rewrite the (uncontrolled) body textarea, e.g. when the page link is switched or removed.
  const applyBody = useCallback((fn: (b: string) => string) => {
    const el = textareaRef.current;
    const next = fn(el?.value ?? body);
    setBody(next);
    if (el) el.value = next;
  }, [body]);

  const linkState = useDraftLink({
    accountId,
    contactId: contact.id,
    accountName: cleanAccountName,
    initial: initialLink,
    origin: linkOrigin,
    resetKey: String(draftKey),
    applyBody,
  });

  // Rich copy: pasted into a compose window, the link line arrives as the page picture + link.
  function copyFull() {
    const currentBody = textareaRef.current?.value ?? body;
    const p = linkState.preview && linkState.preview !== "loading" ? linkState.preview : null;
    void copyDraftBody(currentBody, linkState.link, p);
    setCopiedFull(true);
    setTimeout(() => setCopiedFull(false), 1800);
  }

  function openInEmailClient() {
    window.location.href = buildMailtoUrl({ to: contact.email ?? "", subject, body: textareaRef.current?.value ?? body });
  }

  function openInGmail() {
    const currentBody = textareaRef.current?.value ?? body;
    const params = new URLSearchParams({
      view: "cm",
      to: contact.email ?? "",
      su: subject,
      body: currentBody,
    });
    window.open(`https://mail.google.com/mail/?${params.toString()}`, "_blank");
  }

  function formatSourceLabel(url: string): string {
    try {
      const u = new URL(url);
      return u.hostname.replace(/^www\./, "");
    } catch {
      return url;
    }
  }

  // Renders bold (**text**) and bullet lines from GPT output
  function renderBriefLine(line: string, idx: number) {
    if (!line.trim()) return <div key={idx} className="h-2" />;

    // Section headers: **HEADER**
    const headerMatch = line.trim().match(/^\*\*([^*]+)\*\*(?:\s*\*?\(.*\)\*?)?$/);
    if (headerMatch) {
      return (
        <p key={idx} className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground mt-3 mb-1">
          {headerMatch[1]}
        </p>
      );
    }

    // Numbered: "1. ..."
    const numMatch = line.match(/^(\d+)\.\s+(.+)/);
    if (numMatch) {
      return (
        <div key={idx} className="flex gap-2 text-[12px] text-foreground leading-relaxed">
          <span className="text-muted-foreground shrink-0 font-medium">{numMatch[1]}.</span>
          <span>{renderInlineBold(numMatch[2])}</span>
        </div>
      );
    }

    // Bullet: "- ..." or "* ..."
    const bulletMatch = line.match(/^[-*]\s+(.+)/);
    if (bulletMatch) {
      return (
        <div key={idx} className="flex gap-2 text-[12px] text-foreground leading-relaxed">
          <span className="text-muted-foreground shrink-0 mt-0.5">·</span>
          <span>{renderInlineBold(bulletMatch[1])}</span>
        </div>
      );
    }

    // Plain line
    return (
      <p key={idx} className="text-[12px] text-foreground leading-relaxed">
        {renderInlineBold(line)}
      </p>
    );
  }

  function renderInlineBold(text: string) {
    const parts = text.split(/\*\*([^*]+)\*\*/g);
    return parts.map((part, i) =>
      i % 2 === 1 ? <strong key={i} className="font-semibold">{part}</strong> : part
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Draft email for ${fullName}`}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="bg-card rounded-2xl shadow-2xl w-full max-w-xl overflow-hidden flex flex-col max-h-[92vh]">

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border shrink-0">
          <div>
            <h2 className="text-[14px] font-bold text-foreground flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-primary" />
              Draft email — {fullName}
            </h2>
            <p className="text-[12px] text-muted-foreground mt-0.5">
              {contact.title && <>{contact.title} · </>}{accountName}
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close modal"
            className="w-7 h-7 rounded-full hover:bg-muted flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4 text-muted-foreground" />
          </button>
        </div>

        {/* Body */}
        <div className="px-6 py-4 flex flex-col gap-3 overflow-y-auto flex-1 min-h-0">

          {/* Loading */}
          {loading && (
            <div className="flex flex-col items-center justify-center h-56 gap-3 text-muted-foreground">
              <Loader2 className="w-6 h-6 animate-spin text-primary" />
              <p className="text-[13px]">Researching {accountName} and writing email…</p>
            </div>
          )}

          {/* Error */}
          {!loading && error && (
            <div className="flex flex-col items-center justify-center h-40 gap-2 text-destructive">
              <p className="text-[13px] font-medium">{error}</p>
            </div>
          )}

          {/* Content */}
          {!loading && !error && (
            <>
              {/* Research badge + sources */}
              {(
                <div className="rounded-lg border border-border overflow-hidden">
                  <button
                    onClick={() => setSourcesOpen(o => !o)}
                    className="w-full flex items-center gap-2 px-3 py-2 bg-muted/50 hover:bg-muted/80 transition-colors"
                  >
                    <Globe className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                    <p className="text-[11px] text-foreground font-medium flex-1 text-left">
                      {researchSummary({ researchUsed, sourceCount: sources.length, hookSource, personalization })}
                    </p>
                    {sources.length > 0 && (
                      sourcesOpen
                        ? <ChevronUp className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                        : <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                    )}
                  </button>
                  {sourcesOpen && sources.length > 0 && (
                    <div className="px-3 py-2 border-t border-border bg-card flex flex-col gap-1.5">
                      {sources.map((url) => {
                        const isHookSource = hookSource && url === hookSource;
                        return (
                          <div key={url} className={isHookSource ? "rounded-md px-2 py-1 -mx-2" : ""} style={isHookSource ? { background: "rgba(199,231,56,0.12)", border: "1px solid rgba(199,231,56,0.35)" } : {}}>
                            {isHookSource && (
                              <p className="text-[10px] font-bold uppercase tracking-widest mb-0.5" style={{ color: "#5a6e00" }}>Used for hook</p>
                            )}
                            <a
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center gap-1.5 text-[11px] text-primary hover:underline truncate"
                            >
                              <ExternalLink className="w-3 h-3 shrink-0" />
                              {formatSourceLabel(url)}
                              <span className="text-muted-foreground truncate">— {url}</span>
                            </a>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Contact Brief button + panel */}
              <div className="rounded-lg border border-border">
                <button
                  onClick={brief || briefLoading ? () => setBriefOpen(o => !o) : generateBrief}
                  disabled={briefLoading}
                  className="w-full flex items-center gap-2 px-3 py-2 bg-muted/50 hover:bg-muted/80 transition-colors disabled:opacity-60"
                >
                  {briefLoading
                    ? <Loader2 className="w-3.5 h-3.5 text-muted-foreground shrink-0 animate-spin" />
                    : <FileText className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  }
                  <p className="text-[11px] text-muted-foreground italic flex-1 text-left">
                    {briefLoading
                      ? `Writing contact brief for ${contact.firstName}…`
                      : brief
                        ? `Contact brief — ${contact.firstName} ${contact.lastName}`
                        : `Generate contact brief for ${contact.firstName}`}
                  </p>
                  {brief && !briefLoading && (
                    briefOpen
                      ? <ChevronUp className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                      : <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  )}
                </button>

                {briefOpen && (brief || briefError) && (
                  <div className="px-4 py-3 border-t border-border bg-card">
                    {briefError && (
                      <p className="text-[12px] text-destructive">{briefError}</p>
                    )}
                    {brief && (
                      <div className="flex flex-col gap-0.5">
                        {brief.split("\n").map((line, idx) => renderBriefLine(line, idx))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {titleUpdate && (
                <div className="flex items-start gap-2 px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-xs">
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-500" />
                  <p>Research shows their title is now <span className="font-semibold">{titleUpdate}</span>{contact.title ? <> — your records say “{contact.title}”</> : null}. The email was written for the newer title.</p>
                </div>
              )}

              {/* Page link: switch, remove, and the picture it is sent with */}
              <DraftLinkPanel state={linkState} />

              {/* Subject */}
              {subject && (
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground mb-1.5">
                    Subject line
                  </p>
                  <div className="flex items-center gap-2 px-3 py-2 bg-muted/40 rounded-lg border border-border">
                    <p className="text-[13px] font-medium text-foreground flex-1">{subject}</p>
                    <button
                      onClick={copySubject}
                      title="Copy subject"
                      className="text-muted-foreground hover:text-foreground transition-colors"
                    >
                      {copiedSubject
                        ? <Check className="w-3.5 h-3.5 text-green-500" />
                        : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              )}

              {/* Body textarea */}
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground mb-1.5">
                  Email body
                </p>
                <textarea
                  ref={textareaRef}
                  defaultValue={body}
                  className="w-full text-[13px] text-foreground leading-relaxed border border-border rounded-xl p-4 h-52 resize-none focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary/40 bg-muted/20"
                />
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        {!loading && !error && (
          <div className="flex items-center justify-between px-6 py-4 border-t border-border bg-muted/20 shrink-0">
            <button
              onClick={copyFull}
              className="flex items-center gap-2 px-4 py-2 border border-border bg-card text-foreground text-[12px] font-semibold rounded-lg hover:bg-muted/50 transition-colors"
            >
              {copiedFull
                ? <><Check className="w-3.5 h-3.5 text-green-500" />Copied!</>
                : <><Copy className="w-3.5 h-3.5" />Copy email</>}
            </button>

            {contact.email && (
              <div className="flex items-center gap-2">
                <GmailSendButton
                  size="sm"
                  contactId={contact.id}
                  toEmail={contact.email}
                  getSubject={() => subject}
                  getBody={() => textareaRef.current?.value ?? body}
                  link={linkState.link}
                  preview={linkState.preview}
                />
                <GmailDraftButton
                  size="sm"
                  contactId={contact.id}
                  getSubject={() => subject}
                  getBody={() => textareaRef.current?.value ?? body}
                  link={linkState.link}
                  preview={linkState.preview}
                />
                {noGoogle && (
                  <>
                    <button
                      onClick={openInEmailClient}
                      title="Open in default email client"
                      className="flex items-center gap-2 px-3 py-2 border border-border bg-card text-foreground text-[12px] font-semibold rounded-lg hover:bg-muted/50 transition-colors"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      Email client
                    </button>
                    <button
                      onClick={openInGmail}
                      className="flex items-center gap-2 px-4 py-2 text-[12px] font-semibold rounded-lg text-white transition-opacity hover:opacity-90"
                      style={{ background: "#EA4335" }}
                    >
                      <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M24 5.457v13.909c0 .904-.732 1.636-1.636 1.636h-3.819V11.73L12 16.64l-6.545-4.91v9.272H1.636A1.636 1.636 0 0 1 0 19.366V5.457c0-2.023 2.309-3.178 3.927-1.964L5.455 4.64 12 9.548l6.545-4.91 1.528-1.145C21.69 2.28 24 3.434 24 5.457z"/>
                      </svg>
                      Open in Gmail
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
