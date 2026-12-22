"use client";
import { ReactNode } from "react";
import { Check, Input } from "./ui";

export type CoForm = {
  name: string; cin: string; gstin: string; pan: string; tan: string; pfRegNo: string; esicRegNo: string;
  address: string; state: string; pincode: string; phone: string;
  salaryDay: string; pfDay: string; pfCeiling: boolean; pfSp: boolean; adminPct: string; bandLow: string; bandHigh: string;
};

export const emptyCo: CoForm = {
  name: "", cin: "", gstin: "", pan: "", tan: "", pfRegNo: "", esicRegNo: "",
  address: "", state: "", pincode: "", phone: "", salaryDay: "5", pfDay: "15", pfCeiling: true, pfSp: false,
  adminPct: "1", bandLow: "25000", bandHigh: "60000",
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset>
      <legend className="mb-3 w-full border-b border-slate-100 pb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">{title}</legend>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

export function CompanyFields({ v, set }: { v: CoForm; set: (v: CoForm) => void }) {
  const t = (k: Exclude<keyof CoForm, "pfCeiling" | "pfSp">, label: string, extra: object = {}) => (
    <Input label={label} value={v[k]} onChange={(e) => set({ ...v, [k]: e.target.value })} {...extra} />
  );
  return (
    <div className="space-y-6">
      <Section title="Company identity">
        <div className="sm:col-span-2">{t("name", "Company name *", { required: true })}</div>
        <div className="sm:col-span-2">{t("address", "Registered address")}</div>
        {t("state", "State")}
        {t("pincode", "PIN code", { maxLength: 6 })}
        {t("phone", "Phone")}
      </Section>
      <Section title="Statutory registrations">
        {t("cin", "CIN", { placeholder: "U61104KA2024PTC193691" })}
        {t("gstin", "GSTIN", { placeholder: "29ABCDE1234F1Z5", maxLength: 15 })}
        {t("pan", "Company PAN", { maxLength: 10 })}
        {t("tan", "TAN", { maxLength: 10 })}
        {t("pfRegNo", "PF establishment code")}
        {t("esicRegNo", "ESIC code")}
      </Section>
      <Section title="Payroll rules">
        {t("salaryDay", "Salary credited on day (of next month)", { type: "number", min: 1, max: 31 })}
        {t("pfDay", "PF due on day (of next month)", { type: "number", min: 1, max: 31, hint: "Statutory PF due date is the 15th" })}
        {t("adminPct", "Admin charges (% of basic salary)", { type: "number", min: 0, max: 5, step: "0.01" })}
        <div className="flex items-end pb-2">
          <Check label="Limit PF wage to the statutory ceiling (Rs 15,000; Rs 25,000 from 17 Sep 2026)" checked={v.pfCeiling} onChange={(e) => set({ ...v, pfCeiling: e.target.checked })} />
        </div>
        <div className="flex items-end pb-2 sm:col-span-2">
          <Check label="Special allowance counts as PF and gratuity wages (ask your CA)" checked={v.pfSp} onChange={(e) => set({ ...v, pfSp: e.target.checked })} />
        </div>
        {t("bandLow", "Low pay band: monthly gross below (Rs)", { type: "number", min: 0, hint: "Used on the management dashboard" })}
        {t("bandHigh", "High pay band: monthly gross from (Rs)", { type: "number", min: 0 })}
      </Section>
    </div>
  );
}
