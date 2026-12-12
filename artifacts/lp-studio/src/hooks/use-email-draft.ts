import { useState, useEffect, useRef, useCallback } from "react";
import { copyDraftBody, useDraftLink, waitForSavedBrief, type DraftLink } from "@/components/sales/DraftEmailSend";
import { buildMailtoUrl } from "@/lib/email-preview";

const API_BASE = "/api";

export interface Account {
  id: number;
  name: string;
}

export interface Contact {
  id: number;
  firstName: string;
  lastName: string;
  title?: string;
  email?: string;
  accountId?: number;
}

export interface ResearchText {
  person: string;
  linkedin: string;
  company: string;
  site: string;
}

export interface FactWarning {
  factKind: "stat" | "claim" | "quote";
  text: string;
}

interface EmailDraftResult {
  subject?: string;
  body?: string;
  hasMicrosite?: boolean;
  micrositeUrl?: string | null;
  micrositeHotlinkId?: number | null;
  micrositePageId?: number | null;
  linkOrigin?: string;
  accountName?: string;
  researchUsed?: boolean;
  sources?: string[];
  hookSource?: string | null;
  emailTheme?: string | null;
  personalization?: string | null;
  titleUpdate?: string | null;
  researchText?: ResearchText;
  factWarnings?: FactWarning[];
  brief?: string | null;
  briefPending?: boolean;
  researchCachedAt?: string | null;
}

export function useEmailDraft(urlContactId: number | null) {
  // ── Data fetching ──────────────────────────────────────────
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [allContacts, setAllContacts] = useState<Contact[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [contactsLoading, setContactsLoading] = useState(false);

  // ── Selection ──────────────────────────────────────────────
  const [selectedAccountId, setSelectedAccountId] = useState<number | null>(null);
  const [selectedContactId, setSelectedContactId] = useState<number | null>(urlContactId ?? null);
  const [searchContact, setSearchContact] = useState("");
  const [searchAccount, setSearchAccount] = useState("");

  // ── Email generation ───────────────────────────────────────
  const [generating, setGenerating] = useState(false);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [hasMicrosite, setHasMicrosite] = useState(false);
  const [micrositeUrl, setMicrositeUrl] = useState<string | null>(null);
  const [initialLink, setInitialLink] = useState<DraftLink | null>(null);
  const [linkOrigin, setLinkOrigin] = useState("");
  const [cleanAccountName, setCleanAccountName] = useState("");
  const [draftKey, setDraftKey] = useState(0);
  const [researchUsed, setResearchUsed] = useState(false);
  const [sources, setSources] = useState<string[]>([]);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [hookSource, setHookSource] = useState<string | null>(null);
  const [emailTheme, setEmailTheme] = useState<string | null>(null);
  const [personalization, setPersonalization] = useState<string | null>(null);
  const [titleUpdate, setTitleUpdate] = useState<string | null>(null);
  const [researchText, setResearchText] = useState<ResearchText | null>(null);
  const [factWarnings, setFactWarnings] = useState<FactWarning[]>([]);
  const [error, setError] = useState("");
  const [researchCachedAt, setResearchCachedAt] = useState<string | null>(null);

  // ── Copy ───────────────────────────────────────────────────
  const [copiedSubject, setCopiedSubject] = useState(false);
  const [copiedFull, setCopiedFull] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // ── Brief ──────────────────────────────────────────────────
  const [briefLoading, setBriefLoading] = useState(false);
  const [brief, setBrief] = useState("");
  const [briefError, setBriefError] = useState("");
  const [briefOpen, setBriefOpen] = useState(false);

  // ── Derived ────────────────────────────────────────────────
  const selectedContact = allContacts.find((c) => c.id === selectedContactId) ?? null;
  const selectedAccount = accounts.find((a) => a.id === selectedAccountId) ?? null;
  const fullName = selectedContact
    ? [selectedContact.firstName, selectedContact.lastName].filter(Boolean).join(" ")
    : "";

  const filteredAccounts = (searchAccount.trim()
    ? accounts.filter((a) => a.name.toLowerCase().includes(searchAccount.toLowerCase()))
    : accounts
  ).slice().sort((a, b) => a.name.localeCompare(b.name));

  // ── Fetch accounts on mount ────────────────────────────────
  useEffect(() => {
    async function fetchAccounts() {
      try {
        const res = await fetch(`${API_BASE}/sales/accounts`);
        if (res.ok) {
          const data = (await res.json()) as Account[];
          setAccounts(data);
          if (urlContactId) {
            const contactRes = await fetch(`${API_BASE}/sales/contacts/${urlContactId}`);
            if (contactRes.ok) {
              const contact = (await contactRes.json()) as Contact;
              if (contact.accountId) setSelectedAccountId(contact.accountId);
            }
          }
        }
      } catch (err) {
        console.error("Failed to fetch accounts", err);
      } finally {
        setAccountsLoading(false);
      }
    }
    fetchAccounts();
  }, [urlContactId]);

  // ── Fetch contacts when account changes ────────────────────
  useEffect(() => {
    if (!selectedAccountId) { setContacts([]); return; }

    async function fetchContacts() {
      setContactsLoading(true);
      try {
        const res = await fetch(`${API_BASE}/sales/accounts/${selectedAccountId}/contacts`);
        if (res.ok) {
          const data = (await res.json()) as Contact[];
          setContacts(data);
          setAllContacts(data);
        }
      } catch (err) {
        console.error("Failed to fetch contacts", err);
      } finally {
        setContactsLoading(false);
      }
    }
    fetchContacts();
  }, [selectedAccountId]);

  // ── Filter contacts by search ──────────────────────────────
  useEffect(() => {
    if (!searchContact.trim()) { setContacts(allContacts); return; }
    const query = searchContact.toLowerCase();
    setContacts(
      allContacts.filter(
        (c) =>
          c.firstName.toLowerCase().includes(query) ||
          c.lastName.toLowerCase().includes(query) ||
          c.email?.toLowerCase().includes(query) ||
          c.title?.toLowerCase().includes(query)
      )
    );
  }, [searchContact, allContacts]);

  // ── Generate email ─────────────────────────────────────────
  const cancelRef = useRef(false);

  // refresh=true redoes the web research instead of reusing the saved copy.
  const generateEmail = useCallback(async (refresh = false) => {
    if (!selectedContactId || !selectedAccountId) return;
    const startedAt = Date.now();
    const contactId = selectedContactId;

    cancelRef.current = false;
    setGenerating(true);
    setError("");
    setSubject("");
    setBody("");
    setSources([]);
    setHookSource(null);
    setEmailTheme(null);
    setPersonalization(null);
    setTitleUpdate(null);
    setResearchText(null);
    setFactWarnings([]);
    setBrief("");
    setBriefLoading(false);

    try {
      const res = await fetch(`${API_BASE}/sales/draft-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contactId: selectedContactId, accountId: selectedAccountId, refresh }),
      });

      if (cancelRef.current) return;
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error ?? "Failed to generate email");
      }

      const data = (await res.json()) as EmailDraftResult;

      setSubject(data.subject ?? "");
      setBody(data.body ?? "");
      setHasMicrosite(!!data.hasMicrosite);
      setMicrositeUrl(data.micrositeUrl ?? null);
      setInitialLink(data.micrositeUrl && data.micrositeHotlinkId && data.micrositePageId
        ? { url: data.micrositeUrl, hotlinkId: data.micrositeHotlinkId, pageId: data.micrositePageId }
        : null);
      setLinkOrigin(data.linkOrigin ?? "");
      setCleanAccountName(data.accountName ?? "");
      setDraftKey((k) => k + 1);
      setResearchUsed(!!data.researchUsed);
      setSources(data.sources ?? []);
      setHookSource(data.hookSource ?? null);
      setEmailTheme(data.emailTheme ?? null);
      setPersonalization(data.personalization ?? null);
      setTitleUpdate(data.titleUpdate ?? null);
      setResearchText(data.researchText ?? null);
      setFactWarnings(Array.isArray(data.factWarnings) ? data.factWarnings : []);
      setResearchCachedAt(data.researchCachedAt ?? null);
      // The brief is written alongside the email; if it wasn't done yet, pick up the saved copy.
      if (data.brief) {
        setBrief(data.brief);
      } else if (data.briefPending) {
        setBriefLoading(true);
        void waitForSavedBrief(contactId, startedAt, () => cancelRef.current).then((text) => {
          if (cancelRef.current) return;
          if (text) setBrief(text);
          setBriefLoading(false);
        });
      }
    } catch (err) {
      if (!cancelRef.current) {
        setError(err instanceof Error ? err.message : "Error generating email");
      }
    } finally {
      if (!cancelRef.current) setGenerating(false);
    }
  }, [selectedContactId, selectedAccountId]);

  // Auto-generate when contact is selected
  useEffect(() => {
    if (!selectedContactId || !selectedAccountId) return;
    void generateEmail();
    return () => { cancelRef.current = true; };
  }, [selectedContactId, selectedAccountId, generateEmail]);

  // ── Generate brief ─────────────────────────────────────────
  const generateBrief = useCallback(async () => {
    if (briefLoading || !selectedContactId || !selectedAccountId) return;

    setBriefLoading(true);
    setBriefError("");
    setBrief("");
    setBriefOpen(true);

    try {
      const res = await fetch(`${API_BASE}/sales/person-brief`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contactId: selectedContactId, accountId: selectedAccountId, researchText }),
      });

      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error ?? "Failed to generate brief");
      }

      const data = (await res.json()) as { brief?: string };
      setBrief(data.brief ?? "");
    } catch (err) {
      setBriefError(err instanceof Error ? err.message : "Error generating brief");
    } finally {
      setBriefLoading(false);
    }
  }, [briefLoading, selectedContactId, selectedAccountId, researchText]);

  // ── Copy helpers ───────────────────────────────────────────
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
    if (el) { el.value = next; el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; }
  }, [body]);

  const linkState = useDraftLink({
    accountId: selectedAccountId,
    contactId: selectedContactId,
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
    if (!selectedContact?.email) return;
    window.location.href = buildMailtoUrl({ to: selectedContact.email, subject, body: textareaRef.current?.value ?? body });
  }

  function openInGmail() {
    if (!selectedContact?.email) return;
    const currentBody = textareaRef.current?.value ?? body;
    const params = new URLSearchParams({ view: "cm", to: selectedContact.email, su: subject, body: currentBody });
    window.open(`https://mail.google.com/mail/?${params.toString()}`, "_blank");
  }

  // ── Selection helpers ──────────────────────────────────────
  function selectAccount(id: number) {
    setSelectedAccountId(id);
    setSearchAccount("");
  }

  function clearAccount() {
    setSelectedAccountId(null);
    setSelectedContactId(null);
    setSearchAccount("");
  }

  function selectContact(id: number) {
    setSelectedContactId(id);
    setSearchContact("");
  }

  function clearContact() {
    setSelectedContactId(null);
    setSearchContact("");
  }

  return {
    // Data
    accounts, contacts, allContacts, filteredAccounts,
    accountsLoading, contactsLoading,

    // Selection
    selectedAccountId, selectedContactId,
    selectedAccount, selectedContact, fullName,
    searchAccount, setSearchAccount,
    searchContact, setSearchContact,
    selectAccount, clearAccount,
    selectContact, clearContact,

    // Email
    generating, subject, body, hasMicrosite, micrositeUrl, researchUsed,
    sources, sourcesOpen, setSourcesOpen,
    hookSource, emailTheme, personalization, titleUpdate, researchText, error,
    factWarnings, researchCachedAt,
    generateEmail,
    textareaRef,

    // Copy
    copiedSubject, copiedFull,
    copySubject, copyFull,
    openInEmailClient, openInGmail,
    linkState,

    // Brief
    briefLoading, brief, briefError, briefOpen, setBriefOpen,
    generateBrief,
  };
}
