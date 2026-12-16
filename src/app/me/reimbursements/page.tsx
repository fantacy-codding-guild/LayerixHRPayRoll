"use client";
import RequestPage from "@/components/RequestPage";
import { REIMB_CATS } from "@/lib/consts";
import { useMeta } from "@/components/hooks";

export default function Page() {
  const { data: m } = useMeta();
  const pol = m?.policy ?? {};
  return (
    <RequestPage ty="reimb" title="Reimbursements" subtitle="Claim expenses. Your manager approves first, then HR, then Finance pays."
      fields={[
        { k: "cat", label: "Category", kind: "select", required: true, options: REIMB_CATS.map((c) => ({ v: c, l: c })) },
        { k: "amt", label: "Amount (Rs)", kind: "number", required: true },
        { k: "date", label: "Bill date", kind: "date", required: true },
        { k: "billNo", label: "Bill or invoice number", kind: "text", hint: pol.billAbove != null ? `Required above Rs ${pol.billAbove}` : undefined },
        { k: "note", label: "Notes", kind: "area" },
      ]}
      info={<p className="text-xs text-slate-500">Claims must be raised within {pol.claimDays ?? 30} days of the bill date. Keep the original bill: Finance may ask for it.</p>} />
  );
}
