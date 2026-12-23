"use client";
import { ReactNode, useState } from "react";
import { Avatar, Badge, Card, Msg, PageHeader, btnCls } from "@/components/ui";
import { fmtDate, inr } from "@/lib/fmt";
import { useMe } from "@/lib/useMe";
import { SalaryTable, thisMonth } from "@/components/Salary";
import { breakup, exLines } from "@/lib/salary";

function Row({ k, v }: { k: string; v?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-slate-100 py-2.5 text-sm last:border-0">
      <dt className="text-slate-500">{k}</dt>
      <dd className="text-right font-medium text-slate-900">{v || <span className="font-normal text-slate-300">Not provided</span>}</dd>
    </div>
  );
}

function Masked({ v }: { v?: string }) {
  const [show, setShow] = useState(false);
  if (!v) return null;
  return (
    <span>
      {show ? v : "XXXXXX" + v.slice(-4)}{" "}
      <button onClick={() => setShow(!show)} className="ml-1 text-xs font-medium text-brand-600 hover:text-brand-700">{show ? "Hide" : "Show"}</button>
    </span>
  );
}

export default function Profile() {
  const { d, err } = useMe();
  if (!d) return err ? <Msg err={err} /> : <p className="text-sm text-slate-500">Loading...</p>;
  const u = d.user;
  const gross = (u.basic || 0) + (u.hra || 0) + (u.ta || 0) + (u.sp || 0);

  return (
    <>
      <PageHeader title="My profile" subtitle="Your details as registered by HR. Ask HR if anything needs to change." />
      <div className="mb-6 flex items-center gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <Avatar name={u.name} src={u.photo} size="h-16 w-16 text-lg" />
        <div>
          <p className="text-lg font-semibold text-slate-900">{u.name}</p>
          <p className="text-sm text-slate-500">{[u.desig, u.dept].filter(Boolean).join(", ") || "Employee"} at {d.company?.name}</p>
          <div className="mt-2 flex gap-2"><Badge tone="green">Active</Badge>{u.eid && <Badge tone="blue">{u.eid}</Badge>}</div>
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Employment"><dl>
          <Row k="Employee ID" v={u.eid} /><Row k="Designation" v={u.desig} /><Row k="Department" v={u.dept} /><Row k="Location" v={u.loc} />
          <Row k="Date of joining" v={u.doj ? fmtDate(u.doj) : ""} /><Row k="Work email" v={u.email} />
        </dl></Card>
        <Card title="Personal and statutory"><dl>
          <Row k="Date of birth" v={u.dob ? fmtDate(u.dob) : ""} /><Row k="Mobile" v={u.phone} /><Row k="PAN" v={u.pan} />
          <Row k="Aadhaar" v={u.aadhaar4 ? "XXXX XXXX " + u.aadhaar4 : ""} /><Row k="UAN" v={u.uan} /><Row k="PF number" v={u.pfNo} /><Row k="ESIC number" v={u.esicNo} />
        </dl></Card>
        <Card title="Bank account"><dl>
          <Row k="Bank" v={u.bank} /><Row k="Account number" v={<Masked v={u.acc} />} /><Row k="IFSC" v={u.ifsc} />
        </dl></Card>
        <Card title="Salary breakup" subtitle="For a full month, before income tax (TDS). Your payslips show what was paid."
          right={gross > 0 ? <a href={`/api/employees/${u._id}/breakup`} className={btnCls("sec", "shrink-0 !py-1.5")}>PDF</a> : undefined}>
          {d.pay && gross > 0 ? <SalaryTable b={breakup(u, d.pay, { m: thisMonth(), state: d.state, gender: u.gender, ex: exLines(u.extras, d.comps) })} r={d.pay} />
            : <dl><Row k="Gross" v={gross ? inr(gross) : ""} /></dl>}
        </Card>
      </div>
    </>
  );
}
