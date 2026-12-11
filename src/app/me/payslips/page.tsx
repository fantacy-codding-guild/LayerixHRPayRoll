"use client";
import { useMemo, useState } from "react";
import { Badge, Card, Empty, Msg, PageHeader, btnCls, inputCls } from "../../../components/ui";
import { Icon } from "../../../components/icons";
import { fmtDate, fyLabel, inr, monthName } from "../../../lib/fmt";
import { useMe, type Any } from "../../../lib/useMe";

export default function Payslips() {
  const { d, err } = useMe();
  const [fy, setFy] = useState("all");
  const slips: Any[] = useMemo(() => d?.slips ?? [], [d]);
  const years = useMemo(() => [...new Set(slips.map((s) => fyLabel(s.m)))], [slips]);
  const rows = fy === "all" ? slips : slips.filter((s) => fyLabel(s.m) === fy);

  if (!d) return err ? <Msg err={err} /> : <p className="text-sm text-slate-500">Loading...</p>;

  return (
    <>
      <PageHeader title="Payslips" subtitle="Download any of your payslips as PDF."
        actions={years.length > 0 && (
          <select value={fy} onChange={(e) => setFy(e.target.value)} className={inputCls + " !w-44"}>
            <option value="all">All years</option>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        )} />
      <Card flush>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500">
              <tr><th className="px-5 py-3">Month</th><th className="text-right">Gross</th><th className="text-right">Deductions</th><th className="text-right">Take-home</th><th className="pl-6">Salary</th><th>PF</th><th /></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((s) => (
                <tr key={s._id} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3 font-medium text-slate-900">{monthName(s.m)}</td>
                  <td className="text-right">{inr(s.gross)}</td>
                  <td className="text-right text-slate-500">{inr((s.gross || 0) - (s.net || 0))}</td>
                  <td className="text-right font-semibold text-slate-900">{inr(s.net)}</td>
                  <td className="pl-6"><Badge tone={s.paid ? "green" : "amber"}>{s.paid ? "Credited" : "Scheduled"}</Badge><p className="mt-0.5 text-[11px] text-slate-400">{fmtDate(s.payDate)}</p></td>
                  <td><Badge tone={s.pfDone ? "green" : "amber"}>{s.pfDone ? "Deposited" : "Due"}</Badge><p className="mt-0.5 text-[11px] text-slate-400">{fmtDate(s.pfDate)}</p></td>
                  <td className="px-5 text-right"><a href={`/api/slips/${s._id}/pdf`} className={btnCls("sec", "!py-1.5")}><Icon name="download" className="h-4 w-4" />PDF</a></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <Empty title="No payslips yet" text="They appear here once HR publishes them." />}
        </div>
      </Card>
    </>
  );
}
