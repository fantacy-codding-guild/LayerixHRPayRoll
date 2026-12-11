"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api } from "../../../lib/client";
import { Avatar, Badge, Card, Empty, Msg, PageHeader, btnCls, inputCls } from "../../../components/ui";
import { Icon } from "../../../components/icons";
import { fmtDate, inr } from "../../../lib/fmt";
import type { Any } from "../../../lib/useMe";

const status = (e: Any) => (e.exited ? "Left" : e.active ? "Active" : "Invited");
const tones = { Left: "slate", Active: "green", Invited: "amber" } as const;
const TABS = ["All", "Active", "Invited", "Left"] as const;

export default function Employees() {
  const [list, setList] = useState<Any[]>([]);
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<(typeof TABS)[number]>("Active");

  useEffect(() => { api<Any[]>("/api/employees").then(setList).catch((e) => setErr(e.message)); }, []);

  const count = (t: string) => (t === "All" ? list.length : list.filter((e) => status(e) === t).length);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return list.filter((e) => (tab === "All" || status(e) === tab) &&
      (!s || [e.name, e.email, e.eid, e.dept, e.desig].some((v) => String(v ?? "").toLowerCase().includes(s))));
  }, [list, q, tab]);

  return (
    <>
      <PageHeader
        title="Employees"
        subtitle="Add people, manage salary details and mark who has left."
        actions={
          <>
            <a href="/api/employees/export?format=xlsx" className={btnCls("sec")}><Icon name="download" className="h-4 w-4" />Excel</a>
            <a href="/api/employees/export?format=csv" className={btnCls("sec")}><Icon name="download" className="h-4 w-4" />CSV</a>
            <Link href="/hr/employees/import" className={btnCls("sec")}><Icon name="upload" className="h-4 w-4" />Import</Link>
            <Link href="/hr/employees/new" className={btnCls("pri")}><Icon name="plus" className="h-4 w-4" />Add employee</Link>
          </>
        }
      />
      <Msg err={err} />
      <Card flush>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
          <div className="flex gap-1 rounded-lg bg-slate-100 p-1">
            {TABS.map((t) => (
              <button key={t} onClick={() => setTab(t)}
                className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${tab === t ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>
                {t} <span className="ml-1 text-xs text-slate-400">{count(t)}</span>
              </button>
            ))}
          </div>
          <div className="relative w-full sm:w-72">
            <Icon name="search" className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, ID, email, department" className={inputCls + " !pl-9"} />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500">
              <tr><th className="px-5 py-3">Employee</th><th>ID</th><th>Department</th><th className="text-right">Monthly gross</th><th className="pl-6">Status</th><th /></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((e) => {
                const s = status(e) as keyof typeof tones;
                return (
                  <tr key={e._id} className={`hover:bg-slate-50/70 ${e.exited ? "text-slate-400" : ""}`}>
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <Avatar name={e.name} />
                        <div><p className={`font-medium ${e.exited ? "text-slate-500" : "text-slate-900"}`}>{e.name}</p><p className="text-xs text-slate-500">{e.email}</p></div>
                      </div>
                    </td>
                    <td>{e.eid || "-"}</td>
                    <td><p>{e.dept || "-"}</p><p className="text-xs text-slate-400">{e.desig}</p></td>
                    <td className="text-right font-medium">{inr((e.basic || 0) + (e.hra || 0) + (e.ta || 0) + (e.sp || 0))}</td>
                    <td className="pl-6">
                      <Badge tone={tones[s]}>{s}</Badge>
                      {e.exited && e.lwd && <p className="mt-0.5 text-[11px] text-slate-400">{fmtDate(e.lwd)}</p>}
                    </td>
                    <td className="px-5 text-right"><Link href={`/hr/employees/${e._id}`} className="font-medium text-brand-600 hover:text-brand-700">Open</Link></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && <Empty title="No employees found" text={list.length ? "Try a different filter or search." : "Add your first employee or import a file."} />}
        </div>
      </Card>
    </>
  );
}
