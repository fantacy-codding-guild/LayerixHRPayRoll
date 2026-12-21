"use client";
import Link from "next/link";
import { useState } from "react";
import { Badge, Card, Empty, Msg, PageHeader, Stat, inputCls } from "./ui";
import { useApi, type Any } from "./hooks";

// Everyone's document folders at a glance, for HR and Finance: who is missing what, what waits for checking, what expires.

const STORE: Record<string, string> = { layerix: "Layerix storage", m365: "Microsoft 365 (SharePoint)", webdav: "your NAS", s3: "your S3 bucket" };
const FILTERS = [["", "Everyone"], ["missing", "Missing documents"], ["pending", "Waiting for checking"], ["expiring", "Expiring soon"]] as const;

export default function DocsOverview({ base, setupHref }: { base: string; setupHref: string }) {
  const [filter, setFilter] = useState("");
  const [search, setSearch] = useState("");
  const { data, err } = useApi<Any>(`/api/documents/overview?filter=${filter}&search=${encodeURIComponent(search)}`, [filter, search]);

  return (
    <>
      <PageHeader title="Employee documents" subtitle="ID proofs, letters and certificates for every employee, kept in your company's document storage." />
      <Msg err={err} />
      {data && (
        <div className={`mb-6 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 text-sm ${data.store.provider === "layerix" ? "border-sapphire-100 bg-sapphire-50/50" : "border-accent-200 bg-accent-50/50"}`}>
          <span className="font-medium text-slate-800">Saved in {STORE[data.store.provider] ?? data.store.provider}{data.store.siteName ? `, site "${data.store.siteName}"` : ""}</span>
          <span className="text-slate-500">Each person has a folder: <span className="font-mono text-xs">employees/&lt;Emp ID&gt;/&lt;kind&gt;/</span></span>
          {data.canSetup && <Link href={setupHref} className="ml-auto font-medium text-brand-700 hover:underline">{data.store.provider === "layerix" ? "Use SharePoint or a NAS instead" : "Storage settings"}</Link>}
        </div>
      )}
      {data && (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="People" value={data.counts.people} />
          <Stat label="All documents in" value={data.counts.complete} sub={`of ${data.counts.people}`} tone="accent" />
          <Stat label="Waiting for checking" value={data.counts.pending} tone="gold" />
          <Stat label="Expiring in 60 days" value={data.counts.expiring} tone="plum" />
        </div>
      )}
      <Card flush>
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 py-3">
          {FILTERS.map(([k, l]) => (
            <button key={k} onClick={() => setFilter(k)} className={`rounded-full px-3 py-1 text-xs font-medium transition ${filter === k ? "bg-brand-700 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>{l}</button>
          ))}
          <input className={`${inputCls} ml-auto !w-56 !py-1.5`} placeholder="Search name or Emp ID" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {data && !data.rows.length && <Empty title="Nobody here" text={filter ? "No one matches this filter." : "No employees in your reach yet."} />}
        {data?.rows.map((r: Any) => (
          <Link key={r._id} href={`${base}/${r._id}`} className="flex flex-wrap items-center gap-4 border-b border-slate-100 px-5 py-3 transition last:border-0 hover:bg-slate-50">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-slate-900">{r.name} <span className="font-normal text-slate-500">{r.eid}</span></p>
              <p className="truncate text-xs text-slate-500">{[r.dept, r.branch].filter(Boolean).join(" · ")}{r.missing.length ? ` · missing: ${r.missing.join(", ")}` : ""}</p>
            </div>
            <div className="w-40">
              <div className="h-1.5 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${r.done === r.of ? "bg-accent-500" : "bg-gold-500"}`} style={{ width: `${(r.done / Math.max(1, r.of)) * 100}%` }} /></div>
              <p className="mt-1 text-xs text-slate-500">{r.done} of {r.of} needed · {r.total} on file</p>
            </div>
            {r.pending > 0 && <Badge tone="gold">{r.pending} to check</Badge>}
            {r.expiring > 0 && <Badge tone="red">{r.expiring} expiring</Badge>}
          </Link>
        ))}
      </Card>
    </>
  );
}
