import { describe, it, expect } from "vitest";
import { buildFormDraft, parseFormDraft, sheetIdFrom, type FormDraft } from "./formDraft";

const base = {
  id: 4160,
  name: "Book A Demo - Lead Capture",
  submitButtonText: "Book a demo",
  steps: [{ title: "", fields: [
    { id: "a", type: "text", label: "First Name", required: true },
    { id: "b", type: "email", label: "Email Address", required: true },
    { id: "c", type: "select", label: "Job Role", required: false, options: ["Dentist", "Office manager"] },
    { id: "h1", type: "hidden", label: "UTM Source", required: false, defaultValue: "{{utm_source}}" },
    { id: "h2", type: "hidden", label: "Slug", required: false, defaultValue: "{{slug}}" },
    { id: "h3", type: "hidden", label: "Old Field", required: false },
  ] }],
  marketoConfig: { enabled: true, fieldMappings: { "First Name": "firstName", "Email Address": "email", "Job Role": "Doctors_Role__c", "UTM Source": "UTM_Source__c", Slug: "Demand_Gen_Event__c", "Old Field": "Gone__c" }, forms2: { formId: 3006 } },
  chiliPiperConfig: { url: "https://dandy.chilipiper.com/router/x" },
  sheetsConfig: { enabled: true, sheetId: "s" },
  redirectUrl: "https://example.com/thanks",
};

const marketo = [
  { name: "email", displayName: "Email Address" },
  { name: "firstName", displayName: "First Name" },
  { name: "city", displayName: "City" },
  { name: "Doctors_Role__c", displayName: "Doctor's Role" },
  { name: "UTM_Source__c", displayName: "UTM Source" },
  { name: "Demand_Gen_Event__c", displayName: "Demand Gen Event" },
  { name: "insideDandyTourType", displayName: "Inside Dandy Tour Type" },
];

const draft: FormDraft = {
  name: "Lab tour RSVP",
  baseFormId: 4160,
  marketoListId: "1234",
  fields: [
    { label: "First Name", type: "text", required: true },
    { label: "Email Address", type: "email", required: true },
    { label: "Job Role", type: "select" },
    { label: "City", type: "text" },
    { label: "Tour format", type: "select", options: ["In person", "Virtual"], marketoField: "insidedandytourtype" },
    { label: "Dietary needs", type: "textarea" },
    { label: "Plus one", type: "text", marketoField: "Plus_One__c" },
  ],
};

type F = { label: string; type: string; excludeFromCrmSync?: boolean; options?: string[]; defaultValue?: string };
const fieldsOf = (form: Record<string, unknown>) => (form.steps as { fields: F[] }[])[0].fields;

describe("buildFormDraft", () => {
  const { form, report } = buildFormDraft(draft, base, marketo);
  const mappings = (form.marketoConfig as { fieldMappings: Record<string, string> }).fieldMappings;
  const byLabel = Object.fromEntries(fieldsOf(form).map((f) => [f.label, f]));

  it("carries proven mappings, matches real Marketo fields and checks Claude's suggestions", () => {
    expect(mappings).toEqual({
      "First Name": "firstName",
      "Email Address": "email",
      "Job Role": "Doctors_Role__c",
      City: "city",
      "Tour format": "insideDandyTourType",
      "UTM Source": "UTM_Source__c",
      Slug: "Demand_Gen_Event__c",
    });
    expect(report.fields.map((f) => [f.label, f.how])).toEqual([
      ["First Name", "from base form"],
      ["Email Address", "from base form"],
      ["Job Role", "from base form"],
      ["City", "matches a Marketo field"],
      ["Tour format", "Claude's suggestion"],
      ["Dietary needs", "sync off"],
      ["Plus one", "sync off"],
    ]);
    expect(report.marketoChecked).toBe(true);
  });

  it("turns CRM sync off for anything Marketo doesn't have", () => {
    expect(byLabel["Dietary needs"].excludeFromCrmSync).toBe(true);
    expect(byLabel["Plus one"].excludeFromCrmSync).toBe(true);
    expect(byLabel["Old Field"].excludeFromCrmSync).toBe(true);
    expect(byLabel["City"].excludeFromCrmSync).toBeUndefined();
    // Every field that isn't sync-off has a mapping to a real Marketo field.
    const real = new Set(marketo.map((m) => m.name));
    for (const f of fieldsOf(form)) if (!f.excludeFromCrmSync) expect(real.has(mappings[f.label])).toBe(true);
  });

  it("copies hidden tracking fields and the base's options, but not its Chili Piper, redirect, Sheets or Forms2", () => {
    expect(byLabel["Slug"]).toMatchObject({ type: "hidden", defaultValue: "{{slug}}" });
    expect(byLabel["Job Role"].options).toEqual(["Dentist", "Office manager"]);
    expect(form.chiliPiperConfig).toBeNull();
    expect(form.redirectUrl).toBeNull();
    expect(form.sheetsConfig).toBeNull();
    expect(form.marketoConfig).toEqual({ enabled: true, fieldMappings: mappings, listId: "1234" });
    expect(form.submitButtonText).toBe("Book a demo");
  });

  it("without Marketo's field list keeps only the base's mappings", () => {
    const r = buildFormDraft(draft, base, null);
    const m = (r.form.marketoConfig as { fieldMappings: Record<string, string> }).fieldMappings;
    expect(m["City"]).toBeUndefined();
    expect(m["Tour format"]).toBeUndefined();
    expect(m["Email Address"]).toBe("email");
    expect(r.report.marketoChecked).toBe(false);
    expect(r.report.warnings.join(" ")).toMatch(/Marketo field list/);
  });

  it("warns without a base form or an email field", () => {
    const r = buildFormDraft({ name: "x", fields: [{ label: "Name", type: "text" }] }, null, marketo);
    expect(r.report.warnings.join(" ")).toMatch(/no email field/);
    expect(r.report.warnings.join(" ")).toMatch(/No base form/);
  });
});

describe("parseFormDraft", () => {
  it("validates the draft", () => {
    expect(parseFormDraft({ name: "", fields: [] })).toMatch(/name/);
    expect(parseFormDraft({ name: "x", fields: [{ label: "a", type: "date" }] })).toMatch(/type/);
    expect(parseFormDraft({ name: "x", fields: [{ label: "a" }], marketoListId: "abc" })).toMatch(/list's number/);
    expect(parseFormDraft({ name: "x", fields: [{ label: "a" }], marketoListId: 99, baseFormId: "6" })).toMatchObject({ marketoListId: "99", baseFormId: 6 });
  });
});

describe("google sheet", () => {
  const id = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
  it("takes a sheet link or id", () => {
    expect(sheetIdFrom(`https://docs.google.com/spreadsheets/d/${id}/edit#gid=0`)).toBe(id);
    expect(sheetIdFrom(id)).toBe(id);
    expect(sheetIdFrom("https://example.com/sheet")).toBeNull();
  });
  it("validates and stores it on the form, defaulting the tab to Leads", () => {
    expect(parseFormDraft({ name: "x", fields: [{ label: "a" }], googleSheet: { sheet: "nope" } })).toMatch(/link/);
    expect(parseFormDraft({ name: "x", fields: [{ label: "a" }], googleSheet: { sheet: id, tabName: "a/b" } })).toMatch(/tabName/);
    const d = parseFormDraft({ name: "x", fields: [{ label: "Email", type: "email" }], googleSheet: `https://docs.google.com/spreadsheets/d/${id}/edit` });
    expect(d).toMatchObject({ googleSheet: { sheetId: id } });
    const { form } = buildFormDraft(d as FormDraft, null, null);
    expect(form.sheetsConfig).toEqual({ enabled: true, sheetId: id, tabName: "Leads" });
    expect(buildFormDraft({ name: "x", fields: [{ label: "Email", type: "email" }] }, null, null).form.sheetsConfig).toBeNull();
  });
});
