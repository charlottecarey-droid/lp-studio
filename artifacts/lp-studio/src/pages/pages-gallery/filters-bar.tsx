import { LayoutDashboard, Search, Star, Store, User, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AudienceSegment } from "@/lib/brand-config";
import type { FilterStatus, PrivacyFilter, SortBy } from "./types";

interface Props {
  filterStatus: FilterStatus;
  setFilterStatus: (s: FilterStatus) => void;
  sortBy: SortBy;
  setSortBy: (s: SortBy) => void;
  searchQuery: string;
  setSearchQuery: (s: string) => void;
  showMine: boolean;
  segments: AudienceSegment[];
  segmentFilterId: string;
  setSegmentFilterId: (id: string) => void;
  /** Admin-only private / not private filter. Omit to hide the control. */
  privacyFilter?: PrivacyFilter;
  setPrivacyFilter?: (f: PrivacyFilter) => void;
}

export function FiltersBar({
  filterStatus,
  setFilterStatus,
  sortBy,
  setSortBy,
  searchQuery,
  setSearchQuery,
  showMine,
  segments,
  segmentFilterId,
  setSegmentFilterId,
  privacyFilter,
  setPrivacyFilter,
}: Props) {
  return (
    <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-3">
      <div className="flex gap-1 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap sm:overflow-visible sm:pb-0">
        {((["All", "Mine", "Draft", "Published", "Running", "Templates", "Hubs", "Microsites"] as const)
          .filter(s => s !== "Mine" || showMine)
        ).map(status => (
          <button
            key={status}
            onClick={() => setFilterStatus(status)}
            className={cn(
              "px-3 py-1.5 rounded-md text-[13px] font-medium transition-all whitespace-nowrap flex items-center gap-1.5",
              filterStatus === status
                ? "bg-foreground/10 text-foreground"
                : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
            )}
            title={status === "Mine" ? "Pages you authored or last updated" : status === "Hubs" ? "Customer Partner Workspaces (kept out of the other tabs)" : status === "Microsites" ? "Practice sign-up microsites (kept out of the other tabs)" : undefined}
            data-pages-filter={status}
          >
            {status === "Mine" && <User className="w-3 h-3" />}
            {status === "Templates" && <Star className="w-3 h-3" />}
            {status === "Hubs" && <LayoutDashboard className="w-3 h-3" />}
            {status === "Microsites" && <Store className="w-3 h-3" />}
            {status === "Mine" ? "My Pages" : status === "Hubs" ? "Partner Workspaces" : status}
          </button>
        ))}
      </div>
      {segments.length > 0 && (
        <div className="flex items-center gap-2 sm:ml-auto w-full sm:w-auto">
          <label className="text-[12px] text-muted-foreground shrink-0" htmlFor="pages-segment-filter">
            Segment
          </label>
          <select
            id="pages-segment-filter"
            value={segmentFilterId}
            onChange={e => setSegmentFilterId(e.target.value)}
            className="text-[13px] border border-border rounded-lg bg-background py-1.5 pl-2.5 pr-7 outline-none focus:ring-1 focus:ring-ring"
            title="Filter by audience segment"
          >
            <option value="">All segments</option>
            {segments.map(s => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </div>
      )}
      {privacyFilter !== undefined && setPrivacyFilter && (
        <div className={cn("flex items-center gap-2 w-full sm:w-auto", segments.length === 0 && "sm:ml-auto")}>
          <label className="text-[12px] text-muted-foreground shrink-0" htmlFor="pages-privacy-filter">
            Visibility
          </label>
          <select
            id="pages-privacy-filter"
            value={privacyFilter}
            onChange={e => setPrivacyFilter(e.target.value as PrivacyFilter)}
            className="text-[13px] border border-border rounded-lg bg-background py-1.5 pl-2.5 pr-7 outline-none focus:ring-1 focus:ring-ring"
            title="Private pages are only seen by workspace admins"
          >
            <option value="all">All pages</option>
            <option value="private">Private only</option>
            <option value="visible">Not private</option>
          </select>
        </div>
      )}
      <div className={cn("flex items-center gap-2 w-full sm:w-auto", segments.length === 0 && privacyFilter === undefined && "sm:ml-auto")}>
        <label className="text-[12px] text-muted-foreground shrink-0" htmlFor="pages-sort-by">
          Sort
        </label>
        <select
          id="pages-sort-by"
          value={sortBy}
          onChange={e => setSortBy(e.target.value as SortBy)}
          className="text-[13px] border border-border rounded-lg bg-background py-1.5 pl-2.5 pr-7 outline-none focus:ring-1 focus:ring-ring"
          title="Sort pages"
        >
          <option value="recent">Recent</option>
          <option value="author">Author</option>
          <option value="created">Date created</option>
        </select>
      </div>
      <div className="relative w-full sm:w-56">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
        <input
          type="text"
          placeholder="Search by title, slug, or author…"
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          className="w-full pl-8 pr-8 py-1.5 text-[13px] border border-border rounded-lg bg-background outline-none focus:ring-1 focus:ring-ring placeholder:text-muted-foreground/60"
        />
        {searchQuery && (
          <button
            onClick={() => setSearchQuery("")}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
