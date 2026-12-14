/**
 * "About Us — Team" (`about-team`) in prompt-generated pages.
 *
 * The block shows real people, so the model may only fill it from two
 * sources: the workspace's saved team members, and people the user named in
 * the request. Anyone else the model writes in is removed here — an invented
 * founder on an About page is worse than an empty roster. A block left with
 * no people is KEPT (empty), so the page still carries the block the user
 * asked for and the editor shows where to add people; the published page
 * renders nothing for it until they do.
 */

export interface SavedTeamMember {
  name: string;
  role?: string;
  email?: string;
  photo?: string;
}

/** True when the request is about the company or its people. */
export function mentionsAboutOrTeam(prompt: string | null | undefined): boolean {
  return /\b(about|team|people|founders?|leadership|staff|who we are)\b/i.test(prompt ?? "");
}

/** Schema line advertised to the model in AVAILABLE BLOCK TYPES. */
export const ABOUT_TEAM_SCHEMA_LINE =
  `- "about-team": About Us — Team. An editorial spotlight on one person (portrait, name, role, location, focus, bio) with a clickable roster of the rest of the team. Use it when the request asks for an "about us", "about", "team", "our people" or "founders" block or section. REAL PEOPLE ONLY: fill members ONLY from the ABOUT TEAM PEOPLE section of this brief or from people the USER REQUEST names — never invent a person, a role or a bio. If no real people are available, still include the block with members set to []. Props: showHeader (boolean), eyebrow (2–4 words), headline (4–10 words), subheadline (15–30 words), members (array of {name (full name, verbatim), role (verbatim, or ""), photo (verbatim Photo URL from the brief, or ""), location (""), focus (""), bio ("" unless the brief or request supplies it), linkedinUrl (""), email (verbatim, or "")}).`;

/** Prompt section listing the people the model may use. */
export function buildAboutTeamSection(members: readonly SavedTeamMember[]): string {
  if (members.length === 0) {
    return 'ABOUT TEAM PEOPLE: (none saved) — an "about-team" block may only list people the USER REQUEST names. If it names none, set members to []. Never invent a person.';
  }
  const lines = members
    .map((m) => {
      const bits = [`- Name: ${m.name}`];
      if (m.role) bits.push(`Role: ${m.role}`);
      if (m.email) bits.push(`Email: ${m.email}`);
      bits.push(`Photo: ${m.photo || "(none — leave photo empty)"}`);
      return bits.join(" | ");
    })
    .join("\n");
  return `ABOUT TEAM PEOPLE (the real people you may put in an "about-team" block, besides anyone the USER REQUEST names — copy name, role, email and Photo URL verbatim; never invent a person):\n${lines}`;
}

const norm = (v: unknown): string =>
  (typeof v === "string" ? v : "").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Keep only real people in every `about-team` block. A saved team member
 * (matched by email, then name) has role/email/photo forced to the saved
 * values. A person named in the request is kept with the photo cleared.
 * Everyone else is removed. Mutates in place; returns how many were removed.
 */
export function enforceRealAboutTeamMembers(
  blocks: unknown[],
  saved: readonly SavedTeamMember[],
  prompt: string | null | undefined,
): { removed: number; emptied: number } {
  let removed = 0;
  let emptied = 0;
  if (!Array.isArray(blocks)) return { removed, emptied };
  const promptText = norm(prompt);
  const byEmail = new Map(saved.filter((m) => norm(m.email)).map((m) => [norm(m.email), m]));
  const byName = new Map(saved.map((m) => [norm(m.name), m]));

  for (const b of blocks as Array<{ type?: unknown; props?: unknown }>) {
    if (b?.type !== "about-team") continue;
    if (!b.props || typeof b.props !== "object") b.props = {};
    const props = b.props as { members?: unknown };
    const input = Array.isArray(props.members) ? props.members : [];
    const kept: Record<string, unknown>[] = [];
    for (const raw of input) {
      if (!raw || typeof raw !== "object") {
        removed++;
        continue;
      }
      const m = raw as Record<string, unknown>;
      const name = norm(m.name);
      if (!name) {
        removed++;
        continue;
      }
      const match = byEmail.get(norm(m.email)) ?? byName.get(name);
      if (match) {
        kept.push({
          ...m,
          name: match.name,
          role: match.role || (typeof m.role === "string" ? m.role : ""),
          email: match.email ?? "",
          photo: match.photo ?? "",
        });
      } else if (name.includes(" ") && promptText.includes(name)) {
        kept.push({ ...m, photo: "" });
      } else {
        removed++;
      }
    }
    props.members = kept;
    if (kept.length === 0) emptied++;
  }
  return { removed, emptied };
}
