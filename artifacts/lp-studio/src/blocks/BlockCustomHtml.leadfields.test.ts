import { describe, it, expect } from "vitest";
import { frameLeadFields } from "./BlockCustomHtml";
import type { FormStep } from "@/lib/block-types";

const steps: FormStep[] = [{
  title: "",
  fields: [
    { id: "f1", type: "text", label: "First Name", required: true },
    { id: "f2", type: "email", label: "Email", required: true },
    { id: "f3", type: "select", label: "Role", required: false, options: ["Dentist", "Office manager"] },
    { id: "f4", type: "hidden", label: "Lead Source", required: false, defaultValue: "Website" },
  ],
}];

describe("frameLeadFields", () => {
  it("shapes the lead like the LP Studio form's own submission", () => {
    const fields = frameLeadFields({ email: "a@b.co", fields: { firstName: "Ana" }, formId: 6, values: { role: "Dentist" } }, steps);
    expect(fields).toEqual({ "First Name": "Ana", Email: "a@b.co", Role: "Dentist", "Lead Source": "Website", Source: "custom-html" });
    expect(Object.keys(fields).slice(0, 4)).toEqual(["First Name", "Email", "Role", "Lead Source"]);
  });

  it("keeps the plain contact fields without a form", () => {
    expect(frameLeadFields({ email: "a@b.co", fields: { company: "Acme" } }, null)).toEqual({ company: "Acme", email: "a@b.co", source: "custom-html" });
  });
});
