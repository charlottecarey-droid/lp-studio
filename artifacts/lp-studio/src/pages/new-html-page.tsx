/**
 * New HTML page — /pages/new-html, and /pages/new-html?page=<id> to change one.
 *
 * A deliberately plain screen so someone's Claude, driving a browser the
 * person is signed in to, can make a page from HTML it wrote: title, slug,
 * one big HTML box, one button. The page is created as a draft with a single
 * custom-html block; publishing stays in the builder. The same thing through
 * the Claude connector: create_html_page / update_html_page.
 */
import { useEffect, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Loader2 } from "lucide-react";
import { AppLayout } from "@/components/layout/app-layout";
import { HTML_PAGE_PATH, HTML_PAGE_RULES, editableHtmlBlock, rankForms, type FormListing, htmlBlocksOf, newHtmlPageBlocks, slugFromTitle, withHtml } from "@/lib/claude-html-pages";

interface LoadedPage {
  id: number;
  title: string;
  slug: string;
  status: string;
  blocks: unknown[];
  blocksVersion?: string;
}

async function errorOf(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return body.error ?? fallback;
}

export default function NewHtmlPage() {
  const search = useSearch();
  const [, navigate] = useLocation();
  const params = new URLSearchParams(search);
  const pageId = Number(params.get("page")) || null;
  const justCreated = params.has("created");

  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [html, setHtml] = useState("");
  const [page, setPage] = useState<LoadedPage | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [forms, setForms] = useState<FormListing[] | null>(null);

  // The workspace's LP Studio forms, so Claude (or the person) can pick which
  // one an HTML form submits through.
  useEffect(() => {
    let alive = true;
    const json = (url: string) => fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    Promise.all([json("/api/lp/forms"), json("/api/lp/forms/usage")])
      .then(([rows, usage]) => { if (alive) setForms(rankForms(rows, (usage as { livePages?: Record<string, number> } | null)?.livePages ?? {})); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    setPage(null); setLoadError(null); setError(null); setSavedAt(null);
    if (!pageId) { setHtml(""); return; }
    let alive = true;
    fetch(`/api/lp/pages/${pageId}`)
      .then(async (r) => {
        if (!r.ok) throw new Error(r.status === 404 ? `There's no page ${pageId} in this workspace.` : "Couldn't load that page.");
        return (await r.json()) as LoadedPage;
      })
      .then((p) => {
        if (!alive) return;
        setPage(p);
        const block = editableHtmlBlock(p.blocks);
        setHtml(typeof block?.props?.html === "string" ? (block.props.html as string) : "");
      })
      .catch((e: unknown) => { if (alive) setLoadError(e instanceof Error ? e.message : "Couldn't load that page."); });
    return () => { alive = false; };
  }, [pageId]);

  async function create() {
    setError(null);
    if (!title.trim()) return setError("Add a page title.");
    if (!html.trim()) return setError("Paste the page HTML.");
    const wanted = slug.trim() ? slugFromTitle(slug) : slugFromTitle(title);
    setBusy(true);
    try {
      for (let n = 1; n <= 5; n++) {
        const tryslug = n === 1 ? wanted : `${wanted}-${n}`;
        const res = await fetch("/api/lp/pages", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: title.trim(), slug: tryslug, status: "draft", blocks: newHtmlPageBlocks(html) }),
        });
        if (res.ok) {
          const created = (await res.json()) as { id: number };
          navigate(`${HTML_PAGE_PATH}?page=${created.id}&created=1`);
          return;
        }
        if (res.status === 409 && !slug.trim()) continue;
        throw new Error(res.status === 409 ? `The URL slug "${tryslug}" is already used. Choose another.` : await errorOf(res, "Couldn't create the page."));
      }
      throw new Error("Couldn't find a free URL slug. Enter one.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't create the page.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!page) return;
    const block = editableHtmlBlock(page.blocks);
    if (!block?.id) return;
    if (!html.trim()) return setError("Paste the page HTML.");
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/lp/pages/${page.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blocks: withHtml(page.blocks, block.id, html), baseBlocksVersion: page.blocksVersion, versionNote: "Replaced the page HTML" }),
      });
      if (res.status === 409) throw new Error("Someone saved this page since it was loaded. Reload this screen and paste the HTML again.");
      if (!res.ok) throw new Error(await errorOf(res, "Couldn't save the HTML."));
      const saved = (await res.json()) as LoadedPage;
      setPage(saved);
      setSavedAt(new Date());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the HTML.");
    } finally {
      setBusy(false);
    }
  }

  const htmlCount = page ? htmlBlocksOf(page.blocks).length : 0;
  const editable = page ? editableHtmlBlock(page.blocks) : null;
  const isLive = page?.status === "published";

  return (
    <AppLayout>
    <div className="max-w-4xl mx-auto px-6 py-8 space-y-6" data-testid="html-page-screen">
      <div>
        <h1 className="text-2xl font-semibold">{pageId ? "Change an HTML page" : "New HTML page"}</h1>
        <p className="text-sm text-muted-foreground mt-1">
          {pageId
            ? "Replace the page's HTML and save. Everything else on the page stays as it is."
            : "Paste a complete HTML page. It's created as a draft with one Custom HTML block; review and publish it in the builder."}
        </p>
      </div>

      {pageId && !page && !loadError && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin" /> Loading page {pageId}…</div>
      )}
      {loadError && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{loadError}</div>}

      {page && (
        <Card className="p-4 space-y-2" data-testid="html-page-result">
          {justCreated && <p className="text-sm font-medium text-green-700" role="status">Draft page created.</p>}
          <dl className="grid grid-cols-[8rem_1fr] gap-y-1 text-sm">
            <dt className="text-muted-foreground">Page</dt>
            <dd data-testid="html-page-title">{page.title}</dd>
            <dt className="text-muted-foreground">Page ID</dt>
            <dd data-testid="html-page-id">{page.id}</dd>
            <dt className="text-muted-foreground">Status</dt>
            <dd data-testid="html-page-status">{isLive ? "Published (live)" : page.status === "pending_review" ? "In review" : "Draft"}</dd>
          </dl>
          <div className="flex flex-wrap gap-4 text-sm pt-1">
            <a href={`/preview/${encodeURIComponent(page.slug)}`} target="_blank" rel="noreferrer" className="text-primary underline" data-testid="html-page-preview">Preview</a>
            <Link href={`/builder/${page.id}`} className="text-primary underline" data-testid="html-page-builder">Open in builder (to publish)</Link>
          </div>
        </Card>
      )}

      {page && !editable && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800" role="alert">
          {htmlCount === 0
            ? "This page has no Custom HTML block, so its HTML can't be changed here. Edit it in the builder."
            : `This page has ${htmlCount} Custom HTML blocks. Edit them in the builder.`}
        </div>
      )}

      {(!pageId || editable) && (
        <Card className="p-4 space-y-4">
          {!pageId && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="html-page-title-input">Page title</Label>
                <Input id="html-page-title-input" aria-label="Page title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Spring lab tour" className="mt-1" data-testid="html-page-title-input" />
              </div>
              <div>
                <Label htmlFor="html-page-slug-input">URL slug (optional)</Label>
                <Input id="html-page-slug-input" aria-label="URL slug (optional)" value={slug} onChange={(e) => setSlug(e.target.value)} placeholder={title ? slugFromTitle(title) : "spring-lab-tour"} className="mt-1" data-testid="html-page-slug-input" />
              </div>
            </div>
          )}
          <div>
            <Label htmlFor="html-page-code">Page HTML</Label>
            <Textarea
              id="html-page-code"
              aria-label="Page HTML"
              value={html}
              onChange={(e) => setHtml(e.target.value)}
              placeholder="<!DOCTYPE html>…"
              rows={18}
              spellCheck={false}
              className="mt-1 font-mono text-xs"
              data-testid="html-page-code"
            />
          </div>
          {isLive && <p className="text-sm text-amber-700">This page is live. Saving changes the live page straight away.</p>}
          {error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert" data-testid="html-page-error">{error}</div>}
          <div className="flex items-center gap-3">
            <Button onClick={pageId ? save : create} disabled={busy} data-testid="html-page-submit">
              {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {pageId ? "Save HTML" : "Create draft page"}
            </Button>
            {savedAt && <span className="text-sm text-green-700" role="status" data-testid="html-page-saved">Saved at {savedAt.toLocaleTimeString()}.</span>}
          </div>
        </Card>
      )}

      <Card className="p-4" data-testid="html-page-forms">
        <h2 className="text-sm font-semibold">Lead forms</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          A form in the HTML submits through one of these by its ID, using its field labels. That form decides where the leads go. Most used first.
          Embedded Marketo or HubSpot forms don't work inside the HTML.
        </p>
        {forms === null ? (
          <p className="mt-2 text-sm text-muted-foreground">Loading forms…</p>
        ) : forms.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">No forms in this workspace yet. Make one under Forms first.</p>
        ) : (
          <ul className="mt-2 space-y-2 text-sm">
            {forms.map((f) => (
              <li key={f.id} className="rounded-md border px-3 py-2" data-testid={`html-page-form-${f.id}`}>
                <div>
                  <span className="font-medium">{f.name}</span> <span className="text-muted-foreground">· ID {f.id} · used on {f.livePages} live page{f.livePages === 1 ? "" : "s"}</span>
                </div>
                <div className="text-muted-foreground">
                  Fields: {f.fields.length ? f.fields.map((fl) => `${fl.label}${fl.required ? " (required)" : ""}${fl.options ? ` [${fl.options.join(" / ")}]` : ""}`).join(", ") : "none"}
                </div>
                <div className="text-muted-foreground">Leads go to: {f.routesTo.length ? f.routesTo.join(", ") : "LP Studio only"}</div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="p-4">
        <h2 className="text-sm font-semibold">How the HTML works on the page</h2>
        <ul className="mt-2 space-y-1.5 text-sm text-muted-foreground list-disc pl-5" data-testid="html-page-rules">
          {HTML_PAGE_RULES.map((r) => <li key={r}>{r}</li>)}
        </ul>
      </Card>
    </div>
    </AppLayout>
  );
}
