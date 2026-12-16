"use client";
import RequestPage from "@/components/RequestPage";
import { Card } from "@/components/ui";
import { useMeta } from "@/components/hooks";
import { inr } from "@/lib/fmt";

export default function Page() {
  const { data: m } = useMeta();
  const pol = m?.policy ?? {};
  return (
    <RequestPage ty="loan" title="Loans and advances" subtitle="Request a salary advance or a loan. The EMI is deducted from your payslip automatically after it is paid out."
      fields={[
        { k: "kind", label: "Type", kind: "select", required: true, options: [{ v: "advance", l: "Salary advance (deducted next month)" }, { v: "loan", l: "Loan (monthly EMI)" }] },
        { k: "amt", label: "Amount (Rs)", kind: "number", required: true },
        { k: "months", label: "Repayment months", kind: "number", show: (f) => f.kind === "loan", hint: `Up to ${pol.loanMonths ?? 24} months` },
        { k: "why", label: "Reason", kind: "area" },
      ]}
      aside={(d) => (
        <Card title="Your balance"><p className="text-2xl font-semibold text-slate-900">{inr(d.outstanding)}</p><p className="mt-1 text-xs text-slate-500">Outstanding. The maximum is {pol.loanMultiple ?? 3} x your monthly gross, and only one open loan is allowed.</p></Card>
      )} />
  );
}
