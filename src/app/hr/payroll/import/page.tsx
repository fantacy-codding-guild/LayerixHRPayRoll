"use client";
import Link from "next/link";
import { useState } from "react";
import ImportWizard, { Field } from "../../../../components/ImportWizard";
import { PageHeader, btnCls, inputCls } from "../../../../components/ui";
import { monthName } from "../../../../lib/fmt";

const fields: Field[] = [
  { key: "eid", label: "Employee ID", aliases: ["emp id", "empid", "employee code", "emp code", "id"] },
  { key: "email", label: "Email", aliases: ["email id", "mail"] },
  { key: "wd", label: "Working Days", aliases: ["work days", "days in month", "total days"] },
  { key: "lop", label: "Absent Days (LOP)", aliases: ["absent days", "absent", "lop", "loss of pay", "loss of pay leave", "lop days"] },
  { key: "cl", label: "Casual Leave", aliases: ["cl"] },
  { key: "ml", label: "Medical Leave", aliases: ["ml", "sick leave"] },
  { key: "adv", label: "Advance", aliases: ["advance amount", "advance deduction"] },
  { key: "ptax", label: "Professional Tax", aliases: ["pt", "prof tax", "ptax"] },
  { key: "payDate", label: "Salary Date", aliases: ["salary credit date", "pay date", "credit date", "salary credited on"] },
  { key: "paid", label: "Salary Credited", aliases: ["paid", "credited", "salary paid"] },
  { key: "pfDate", label: "PF Date", aliases: ["pf deposit date", "pf paid date", "pf due date"] },
  { key: "pfDone", label: "PF Deposited", aliases: ["pf done", "pf paid"] },
];

const prevMonth = () => {
  const n = new Date();
  return new Date(Date.UTC(n.getFullYear(), n.getMonth() - 1, 1)).toISOString().slice(0, 7);
};

export default function ImportPayroll() {
  const [m, setM] = useState(prevMonth());
  return (
    <>
      <PageHeader title="Import attendance" subtitle="Upload only what changes each month: working days and absent days. Everything else is optional."
        actions={<Link href="/hr/payroll" className={btnCls("sec")}>Back to payroll</Link>} />
      <div className="mb-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <label className="block max-w-xs">
          <span className="mb-1.5 block text-xs font-medium text-slate-600">Month this file is for</span>
          <input type="month" value={m} onChange={(e) => setM(e.target.value)} className={inputCls} />
        </label>
        <p className="mt-3 text-sm text-slate-600">
          Rows are matched by <b>Employee ID</b> (or Email). Blank cells keep the existing value; for a new payslip they default to 0 absent days, the company salary and PF dates, and not credited. Gross, PF and net are recalculated. Tip: use <b>Export</b> on the Payroll page for {monthName(m)}, fill in the absent days and import it back.
        </p>
      </div>
      <ImportWizard key={m} fields={fields} endpoint="/api/payroll/import" extra={{ m }} sample={{ eid: "LX001", wd: "30", lop: "2" }}
        templateKeys={["eid", "wd", "lop"]} templateName={`attendance-${m}.csv`} needOne={["eid", "email"]} />
    </>
  );
}
