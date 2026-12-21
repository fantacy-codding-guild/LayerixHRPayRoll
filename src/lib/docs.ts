/**
 * Employee document categories. Pure data (no database) so pages and tests can import it.
 * confidential: only people with document.edit over the employee see these (not Finance, not the plain viewer).
 * emp: the employee may submit this kind themselves (HR then verifies it).
 * need: on the checklist every employee should have.
 */
export type DocCat = { k: string; n: string; hint?: string; confidential?: boolean; emp?: boolean; need?: boolean; expires?: boolean };

export const DOC_CATS: DocCat[] = [
  { k: "pan", n: "PAN card", emp: true, need: true },
  { k: "aadhaar", n: "Aadhaar (masked)", hint: "Only the masked copy with the last 4 digits visible (UIDAI rules).", emp: true, need: true },
  { k: "address", n: "Address proof", emp: true, need: true },
  { k: "photo_id", n: "Passport / other photo ID", emp: true, expires: true },
  { k: "bank", n: "Bank proof (cancelled cheque or passbook)", emp: true, need: true },
  { k: "education", n: "Education certificates", emp: true, need: true },
  { k: "experience", n: "Experience and relieving letters (previous jobs)", emp: true },
  { k: "offer", n: "Offer letter", need: true },
  { k: "appointment", n: "Appointment letter" },
  { k: "contract", n: "Contract, NDA, policies signed", expires: true },
  { k: "tax", n: "Tax and investment proofs", emp: true },
  { k: "revision", n: "Salary revision letters" },
  { k: "exit", n: "Exit documents (resignation, relieving, F&F)" },
  { k: "medical", n: "Medical records", confidential: true, emp: true },
  { k: "background", n: "Background verification", confidential: true },
  { k: "disciplinary", n: "Warnings and disciplinary", confidential: true },
  { k: "other", n: "Other", emp: true },
];

export const catOf = (k: string) => DOC_CATS.find((c) => c.k === k);
export const NEEDED = DOC_CATS.filter((c) => c.need).map((c) => c.k);

/** Folder for a category in the company's store: employees/<Emp ID>/<category>. */
export const docFolder = (eid: string | undefined, uid: string, cat: string) =>
  `employees/${(eid || `id-${uid}`).replace(/[^\w-]+/g, "_").slice(0, 40) || `id-${uid}`}/${cat}`;
