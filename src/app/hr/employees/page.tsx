"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { Avatar, Badge, Card, Empty, Msg, PageHeader, btnCls, inputCls } from "@/components/ui";
import { Icon } from "@/components/icons";
import { fmtDate, inr } from "@/lib/fmt";
import type { Any } from "@/components/hooks";

const status = (e: Any) => (e.exited ? "Left" : e.active ? "Active" : "Invited");
const tones = { Left: "slate", Active: "green", Invited: "amber" } as const;
const TABS = [["Active", "active"], ["Invited", "invited"], ["Left", "left"], ["All", "all"]] as const;
const LIMIT = 25;

export default function Employees() {
  const [data, setData] = useState<Any>({ items: [], total: 0, counts: {} });
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  const [dq, setDq] = useState("");
  const [tab, setTab] = useState("active");
  const [page, setPage] = useState(1);

  useEffect(() => { const t = setTimeout(() => { setDq(q); setPage(1); }, 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => {
    api(`/api/employees?status=${tab}&q=${encodeURIComponent(dq)}&page=${page}&limit=${LIMIT}`).then(setData).catch((e) => setErr(e.message));
  }, [tab, dq, page]);

  const pages = Math.max(1, Math.ceil(data.total / LIMIT));
  const count = (k: string) => (k === "all" ? data.counts.all : data.counts[k]) ?? "";

  return (
    <>
      <PageHeader
        title="Employees"
        subtitle="Add people, manage salary details and mark who has left."
        actions={
          <>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a file download from an API route, not a page */}
            <a href="/api/employees/export?format=xlsx" className={btnCls("sec")}><Icon name="download" className="h-4 w-4" />Excel</a>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a file download from an API route, not a page */}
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
            {TABS.map(([label, k]) => (
              <button key={k} onClick={() => { setTab(k); setPage(1); }}
                className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${tab === k ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>
                {label} <span className="ml-1 text-xs text-slate-400">{count(k)}</span>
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
              <tr><th className="px-5 py-3">Employee</th><th>ID</th><th>Branch / Department</th><th className="text-right">Monthly gross</th><th className="pl-6">Status</th><th /></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.items.map((e: Any) => {
                const s = status(e) as keyof typeof tones;
                return (
                  <tr key={e._id} className={`hover:bg-slate-50/70 ${e.exited ? "text-slate-400" : ""}`}>
                    <td className="px-5 py-3"><div className="flex items-center gap-3"><Avatar name={e.name} /><div><p className={`font-medium ${e.exited ? "text-slate-500" : "text-slate-900"}`}>{e.name}</p><p className="text-xs text-slate-500">{e.email}</p></div></div></td>
                    <td>{e.eid || "-"}</td>
                    <td><p>{[e.branch, e.dept].filter(Boolean).join(" / ") || "-"}</p><p className="text-xs text-slate-400">{e.desig}</p></td>
                    <td className="text-right font-medium">{inr((e.basic || 0) + (e.hra || 0) + (e.ta || 0) + (e.sp || 0))}</td>
                    <td className="pl-6"><Badge tone={tones[s]}>{s}</Badge>{e.exited && e.lwd && <p className="mt-0.5 text-[11px] text-slate-400">{fmtDate(e.lwd)}</p>}</td>
                    <td className="px-5 text-right"><Link href={`/hr/employees/${e._id}`} className="font-medium text-brand-600 hover:text-brand-700">Open</Link></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!data.items.length && <Empty title="No employees found" text="Try a different filter or search, or add someone." />}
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
