"use client";
import { useState } from "react";
import { Card, Empty, Msg, PageHeader, inputCls } from "./ui";
import { useApi, type Any } from "./hooks";
import AttendanceView from "./AttendanceView";
import DaySheet from "./DaySheet";
import { inr, monthName } from "@/lib/fmt";

// Attendance of a team (manager) or of everyone HR looks after: one day for everybody, or a month per person.
export default function TeamView({ hr }: { hr: boolean }) {
  const [tab, setTab] = useState<"day" | "month">(hr ? "month" : "day");
  return (
    <>
      <PageHeader title={hr ? "Attendance" : "Team attendance"} subtitle={tab === "day" ? "Mark who is in and who is absent, for today or an earlier day." : `Click a person to see their month. ${hr ? "HR" : "You"} can mark days they missed, until payroll for that month is locked.`}
        actions={<div className="flex gap-1 rounded-lg bg-slate-100 p-1">
          {([["day", "One day, everyone"], ["month", "Whole month"]] as const).map(([k, l]) => <button key={k} onClick={() => setTab(k)} aria-pressed={tab === k} className={`rounded-md px-3 py-1.5 text-sm font-medium ${tab === k ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>{l}</button>)}
        </div>} />
      {tab === "day" ? <DaySheet /> : <MonthView hr={hr} />}
    </>
  );
}

function MonthView({ hr }: { hr: boolean }) {
  const [m, setM] = useState(() => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 7)); // this IST month, read once
  const { data, err, reload } = useApi<Any>(`/api/attendance/summary?m=${m}`);
  const [pick, setPick] = useState<Any>(null);
  const rows: Any[] = data?.rows ?? [];
  const showGross = rows.some((r) => r.gross !== null);

  return (
    <>
      <Msg err={err} />
      <Card flush title={monthName(m)} right={<input type="month" aria-label="Month" value={m} onChange={(e) => setM(e.target.value)} className={inputCls + " !w-44"} />}>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500">
              <tr><th className="px-5 py-3">Employee</th><th className="text-right">Present</th><th className="text-right">Home</th><th className="text-right">Site</th><th className="text-right">Half</th><th className="text-right">Leave</th><th className="text-right">Not marked</th><th className="text-right">LOP</th>{showGross && <th className="px-5 text-right">Gross</th>}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.id} onClick={() => setPick(r)} className={`cursor-pointer hover:bg-slate-50 ${pick?.id === r.id ? "bg-brand-50/50" : ""}`}>
                  <td className="px-5 py-3"><p className="font-medium text-slate-900">{r.name}</p><p className="text-xs text-slate-500">{r.eid} {r.dept && `| ${r.dept}`}</p></td>
                  <td className="text-right">{r.present}</td><td className="text-right">{r.wfh}</td><td className="text-right">{r.site}</td><td className="text-right">{r.half}</td><td className="text-right">{r.leave}</td>
                  <td className={`text-right font-medium ${r.unmarked ? "text-red-600" : ""}`}>{r.unmarked}</td><td className="text-right">{r.lop}</td>
                  {showGross && <td className="px-5 text-right">{r.gross !== null ? inr(r.gross) : "-"}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          {data && !rows.length && <Empty title="No team members yet" text={hr ? "Add employees first." : "People who report to you appear here."} />}
        </div>
      </Card>
      {pick && <div className="mt-6"><h2 className="mb-3 text-base font-semibold text-slate-900">{pick.name}</h2><AttendanceView key={`${pick.id}-${m}`} uid={pick.id} mode="fill" start={m} onSaved={reload} /></div>}
    </>
  );
}
