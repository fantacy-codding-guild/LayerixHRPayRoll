"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { Avatar, Badge, Card, Empty, Msg, PageHeader, btnCls, inputCls } from "./ui";
import { Icon } from "./icons";
import { fmtDate, inr } from "@/lib/fmt";
import type { Any } from "./hooks";

const status = (e: Any) => (e.exited ? "Left" : e.active ? "Active" : "Invited");
const tones = { Left: "slate", Active: "green", Invited: "amber" } as const;
// Current first: someone just added is "Invited" until they sign in, and must show up straight away
const TABS = [["Current", "current"], ["Not signed in yet", "invited"], ["Left", "left"], ["All", "all"]] as const;
const LIMIT = 25;

/** The employee list: HR's (`/hr/employees`) and a manager's (`/me/people`). What shows follows what the API allows. */
export default function EmployeesView({ base, title = "Employees", subtitle }: { base: string; title?: string; subtitle: string }) {
  const [data, setData] = useState<Any>({ items: [], total: 0, counts: {} });
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  const [dq, setDq] = useState("");
  const [tab, setTab] = useState("current");
  const [page, setPage] = useState(1);
  const [branch, setBranch] = useState("");
  const can = data.can ?? {};

  useEffect(() => { const t = setTimeout(() => { setDq(q); setPage(1); }, 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => {
    api(`/api/employees?status=${tab}&q=${encodeURIComponent(dq)}&page=${page}&limit=${LIMIT}&branch=${branch}`).then(setData).catch((e) => setErr(e.message));
  }, [tab, dq, page, branch]);

  const pages = Math.max(1, Math.ceil(data.total / LIMIT));
  const count = (k: string) => data.counts[k] ?? "";

  return (
    <>
      <PageHeader
        title={title}
        subtitle={subtitle}
        actions={
          <>
            {can.export && <>
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a file download from an API route, not a page */}
              <a href="/api/employees/export?format=xlsx" className={btnCls("sec")}><Icon name="download" className="h-4 w-4" />Excel</a>
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a file download from an API route, not a page */}
              <a href="/api/employees/export?format=csv" className={btnCls("sec")}><Icon name="download" className="h-4 w-4" />CSV</a>
            </>}
            {can.import && <Link href="/hr/employees/import" className={btnCls("sec")}><Icon name="upload" className="h-4 w-4" />Import</Link>}
            {can.edit && <Link href={`${base}/new`} className={btnCls("pri")}><Icon name="plus" className="h-4 w-4" />Add employee</Link>}
          </>
        }
      />
      <Msg err={err} />
      <Card flush>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
          <div className="flex gap-1 rounded-lg bg-slate-100 p-1">
            {TABS.map(([label, k]) => (
              <button key={k} onClick={() => { setTab(k); setPage(1); }}
                className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${tab === k ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>
                {label} <span className="ml-1 text-xs text-slate-400">{count(k)}</span>
              </button>
            ))}
          </div>
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          {(data.branches ?? []).length > 1 && (
            <select aria-label="Branch" value={branch} onChange={(e) => { setBranch(e.target.value); setPage(1); }} className={inputCls + " sm:!w-48"}>
              <option value="">All branches</option>
              {data.branches.map((b: Any) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          )}
          <div className="relative w-full sm:w-72">
            <Icon name="search" className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, ID, email, department" className={inputCls + " !pl-9"} />
          </div>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500">
              <tr><th className="px-5 py-3">Employee</th><th>ID</th><th>Branch / Department</th>{can.pay && <th className="text-right">Monthly gross</th>}{!can.pay && <th>Mobile</th>}<th className="pl-6">Status</th><th /></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.items.map((e: Any) => {
                const s = status(e) as keyof typeof tones;
                return (
                  <tr key={e._id} className={`hover:bg-slate-50/70 ${e.exited ? "text-slate-400" : ""}`}>
                    <td className="px-5 py-3"><div className="flex items-center gap-3"><Avatar name={e.name} /><div><p className={`font-medium ${e.exited ? "text-slate-500" : "text-slate-900"}`}>{e.name}</p><p className="text-xs text-slate-500">{e.email}</p></div></div></td>
                    <td>{e.eid || "-"}</td>
                    <td><p>{[e.branch, e.dept].filter(Boolean).join(" / ") || "-"}</p><p className="text-xs text-slate-400">{e.desig}</p></td>
                    {can.pay ? <td className="text-right font-medium">{e.basic === undefined ? "-" : inr((e.basic || 0) + (e.hra || 0) + (e.ta || 0) + (e.sp || 0))}</td> : <td>{e.phone || "-"}</td>}
                    <td className="pl-6"><Badge tone={tones[s]}>{s}</Badge>{e.exited && e.lwd && <p className="mt-0.5 text-[11px] text-slate-400">{fmtDate(e.lwd)}</p>}</td>
                    <td className="px-5 text-right">{(can.pay || can.edit) && <Link href={`${base}/${e._id}`} className="font-medium text-brand-600 hover:text-brand-700">Open</Link>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!data.items.length && <Empty title="No employees found" text="Try a different filter or search." />}
        </div>
        {data.total > LIMIT && (
          <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3 text-sm text-slate-600">
            <span>Showing {(page - 1) * LIMIT + 1} to {Math.min(page * LIMIT, data.total)} of {data.total}</span>
            <div className="flex gap-2">
              <button disabled={page <= 1} onClick={() => setPage(page - 1)} className={btnCls("sec", "!py-1.5")}>Previous</button>
              <button disabled={page >= pages} onClick={() => setPage(page + 1)} className={btnCls("sec", "!py-1.5")}>Next</button>
            </div>
          </div>
        )}
      </Card>
    </>
  );
}
