/**
 * Lead forms built by someone's Claude in a signed-in browser (the
 * /forms/new-from-claude screen). The connector does the same with
 * check_form_draft / create_form; its rules live in
 * api-server/src/lib/mcp/pageTools.ts (FORM_BUILD_RULES): keep them in step.
 * The server (lib/formDraft.ts) does the Marketo checking either way.
 */
export const FORM_BUILDER_PATH = "/forms/new-from-claude";

export const FORM_BUILD_STEPS: string[] = [
  "Ask what the form is for and which fields they need.",
  "Pick a base form to start from: the one the team normally uses (the Lead forms list on the New HTML page screen shows each form's live pages and where its leads go). Ask if you're not sure. Its Marketo mappings and hidden tracking fields (UTMs, click ids, event slug) carry over by label, so reuse its exact labels for the same things (e.g. \"Email Address\", \"First Name\").",
  "Ask whether people who submit should be added to a Marketo list. If yes, ask for the list's number (its ID in Marketo) and put it in marketoListId. Never guess one.",
  "Ask whether leads should also go to a Google Sheet. If yes, ask for the sheet's link (and a tab name if they care) and put it in googleSheet. Check form tests access: if LP Studio can't open the sheet, tell them to share it with the email it shows (as Editor) and check again; if Sheets isn't connected in the workspace, an admin can connect it under Settings → Integrations. Without a sheet, rows go to the workspace's default lead sheet if one is set.",
  "Paste the draft and click Check form. Tell the person what the report says in plain words: which fields go to which Marketo field, which stay in LP Studio only (CRM sync off because Marketo has no such field), the list, the sheet, and any warnings.",
  "You may suggest a marketoField for a new field, but only a real Marketo field. LP Studio checks every mapping against Marketo's actual field list and turns CRM sync off for anything that doesn't exist, so a bad field can't make Marketo drop the lead.",
  "Click Create form only after they say yes. New forms have no Chili Piper handoff or redirect. Tell them the form's ID; they can change alerts and other routing under Forms & Leads.",
];

export const FORM_DRAFT_EXAMPLE = {
  name: "Lab tour RSVP",
  baseFormId: 123,
  fields: [
    { label: "First Name", type: "text", required: true },
    { label: "Email Address", type: "email", required: true },
    { label: "Tour format", type: "select", options: ["In person", "Virtual"], marketoField: "Tour_Format__c" },
    { label: "Dietary needs", type: "textarea" },
  ],
  marketoListId: "1234",
  googleSheet: { sheet: "https://docs.google.com/spreadsheets/d/<sheet id>/edit", tabName: "RSVPs" },
  successMessage: "Thanks, you're registered.",
};

/** The lines added to the browser instructions in Settings → Claude. */
export function formInstructionLines(base: string): string[] {
  return [
    "To build a lead form (for an event, say):",
    `- Open ${base}${FORM_BUILDER_PATH}. It takes the draft as JSON: name, baseFormId, fields (label, type: text | email | phone | textarea | select | checkbox, required, options, marketoField), marketoListId, googleSheet ({ sheet: link, tabName }), submitButtonText, successMessage, emailRecipients.`,
    ...FORM_BUILD_STEPS.map((s, i) => `${i + 1}. ${s}`),
  ];
}

export interface SheetReport {
  destination: string;
  ok?: boolean;
  title?: string;
  tabName?: string;
  shareWith?: string | null;
  note?: string;
}

export interface DraftReport {
  marketoChecked: boolean;
  fields: { label: string; type: string; marketoField: string | null; how: string; note?: string }[];
  hiddenFromBase: { label: string; marketoField: string | null; how: string }[];
  warnings: string[];
}

/** Parse the pasted draft JSON, or say what's wrong with it. */
export function parseDraftText(text: string): { draft: Record<string, unknown> } | { error: string } {
  if (!text.trim()) return { error: "Paste the form draft (JSON)." };
  try {
    const v = JSON.parse(text);
    if (!v || typeof v !== "object" || Array.isArray(v)) return { error: "The draft must be a JSON object." };
    return { draft: v as Record<string, unknown> };
  } catch (e) {
    return { error: `That isn't valid JSON: ${e instanceof Error ? e.message : "parse error"}` };
  }
}
