"use client";
import { Check, Input } from "./ui";

export type CoForm = {
  name: string; cin: string; gstin: string; pan: string; tan: string; pfRegNo: string; esicRegNo: string;
  address: string; state: string; pincode: string; phone: string;
  salaryDay: string; pfDay: string; pfCeiling: boolean;
};

export const emptyCo: CoForm = {
  name: "", cin: "", gstin: "", pan: "", tan: "", pfRegNo: "", esicRegNo: "",
  address: "", state: "", pincode: "", phone: "", salaryDay: "5", pfDay: "15", pfCeiling: true,
};

export function CompanyFields({ v, set }: { v: CoForm; set: (v: CoForm) => void }) {
  const t = (k: Exclude<keyof CoForm, "pfCeiling">, label: string, extra: object = {}) => (
    <Input label={label} value={v[k]} onChange={(e) => set({ ...v, [k]: e.target.value })} {...extra} />
  );
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="sm:col-span-2">{t("name", "Company name *", { required: true })}</div>
      {t("cin", "CIN", { placeholder: "U61104KA2024PTC193691" })}
      {t("gstin", "GSTIN", { placeholder: "29ABCDE1234F1Z5", maxLength: 15 })}
      {t("pan", "Company PAN", { maxLength: 10 })}
      {t("tan", "TAN", { maxLength: 10 })}
      {t("pfRegNo", "PF establishment code")}
      {t("esicRegNo", "ESIC code")}
      <div className="sm:col-span-2">{t("address", "Registered address")}</div>
      {t("state", "State")}
      {t("pincode", "PIN code", { maxLength: 6 })}
      {t("phone", "Phone")}
      <div />
      {t("salaryDay", "Salary credited on day (of next month)", { type: "number", min: 1, max: 31 })}
      {t("pfDay", "PF due on day (of next month)", { type: "number", min: 1, max: 31, hint: "Statutory PF due date is the 15th" })}
      <div className="sm:col-span-2">
        <Check
          label="Limit PF wage to Rs 15,000 (statutory ceiling)"
          checked={v.pfCeiling}
          onChange={(e) => set({ ...v, pfCeiling: e.target.checked })}
        />
      </div>
    </div>
  );
}
