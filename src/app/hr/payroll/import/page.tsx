"use client";
import Link from "next/link";
import { useState } from "react";
import ImportWizard, { Field } from "../../../../components/ImportWizard";
import { inputCls } from "../../../../components/ui";
import { monthName } from "../../../../lib/fmt";

const fields: Field[] = [
  {
    key: "eid",
    label: "Employee ID",
    aliases: ["emp id", "empid", "employee code", "emp code", "id"],
  },
  { key: "email", label: "Email", aliases: ["email id", "mail"] },
  {
    key: "wd",
    label: "Working Days",
    aliases: ["work days", "days in month", "total days"],
  },
  {
    key: "lop",
    label: "LOP",
    aliases: ["loss of pay", "loss of pay leave", "lop days"],
  },
  { key: "cl", label: "Casual Leave", aliases: ["cl"] },
  { key: "ml", label: "Medical Leave", aliases: ["ml", "sick leave"] },
  {
    key: "adv",
    label: "Advance",
    aliases: ["advance amount", "advance deduction"],
  },
  {
    key: "ptax",
    label: "Professional Tax",
    aliases: ["pt", "prof tax", "ptax"],
  },
  {
    key: "payDate",
    label: "Salary Date",
    aliases: [
      "salary credit date",
      "pay date",
      "credit date",
      "salary credited on",
    ],
  },
  {
    key: "paid",
    label: "Salary Credited",
    aliases: ["paid", "credited", "salary paid"],
  },
  {
    key: "pfDate",
    label: "PF Date",
    aliases: ["pf deposit date", "pf paid date", "pf due date"],
  },
  { key: "pfDone", label: "PF Deposited", aliases: ["pf done", "pf paid"] },
];

const sample = [
  "LX001",
  "",
  "31",
  "2",
  "0",
  "0",
  "1000",
  "0",
  "05/04/2026",
  "Yes",
  "15/04/2026",
  "No",
];

const prevMonth = () => {
  const n = new Date();
  return new Date(Date.UTC(n.getFullYear(), n.getMonth() - 1, 1))
    .toISOString()
    .slice(0, 7);
};

export default function ImportPayroll() {
  const [m, setM] = useState(prevMonth());
  return (
    <>
      <div className="mb-3 flex items-center justify-between">
        <h1 className="text-xl font-bold">Import attendance &amp; payments</h1>
        <Link href="/hr/payroll" className="text-sm text-indigo-600">
          Back to payroll
        </Link>
      </div>
      <label className="mb-3 block text-sm font-medium">
        Month this file is for
        <input
          type="month"
          value={m}
          onChange={(e) => setM(e.target.value)}
          className={inputCls + " mt-1 !w-48"}
        />
      </label>
      <p className="mb-4 text-sm text-gray-600">
        Rows are matched by <b>Employee ID</b> (or Email). Blank cells keep the
        existing value; for a new payslip they default to 0, the company&apos;s
        salary/PF dates and &quot;not credited&quot;. Amounts recalculate
        automatically. Published payslips only accept date/credited/PF changes.
      </p>
      <ImportWizard
        key={m}
        fields={fields}
        endpoint="/api/payroll/import"
        extra={{ m }}
        sample={sample}
        templateName={`payroll-${m}-template.csv`}
        needOne={["eid", "email"]}
      />
      <p className="mt-2 text-xs text-gray-500">
        Importing for {monthName(m)}.
      </p>
    </>
  );
}
