"use client";
import Link from "next/link";
import { useState } from "react";
import { Badge } from "./ui";
import { useApi, type Any } from "./hooks";

// Pre-payroll check: blockers (publishing is refused) and warnings, each with who and how to fix it.
export default function PrecheckPanel({ m, tick }: { m: string; tick: number }) {
  const { data } = useApi<Any>(`/api/payroll/check?m=${m}`, [m, tick]);
  const [open, setOpen] = useState<string | null>(null);
  if (!data) return null;
  const all = [...data.blockers, ...data.warnings];
  if (!all.length) return <div className="mt-6 rounded-xl border border-accent-200 bg-accent-50/60 px-4 py-3 text-sm font-medium text-accent-800 animate-fade">Pre-payroll check: nothing to fix for this month.</div>;
  return (
    <div className={`mt-6 overflow-hidden rounded-xl border animate-fade ${data.blockers.length ? "border-red-200" : "border-amber-200"}`}>
      <div className={`flex flex-wrap items-center gap-2 px-4 py-3 text-sm ${data.blockers.length ? "bg-red-50 text-red-800" : "bg-amber-50 text-amber-800"}`}>
        <span className="font-semibold">Pre-payroll check</span>
        {data.blockers.length > 0 && <Badge tone="red">{data.blockers.length} to fix before publishing</Badge>}
        {data.warnings.length > 0 && <Badge tone="amber">{data.warnings.length} to look at</Badge>}
      </div>
      <ul className="divide-y divide-slate-100 bg-white">
        {all.map((i: Any) => (
          <li key={i.code} className="px-4 py-2.5">
            <button type="button" onClick={() => setOpen(open === i.code ? null : i.code)} className="flex w-full items-center gap-3 text-left text-sm">
              <span className={`h-2 w-2 shrink-0 rounded-full ${i.level === "block" ? "bg-red-500" : "bg-amber-500"}`} />
              <span className="flex-1 text-slate-800">{i.title}</span>
              <span className="text-xs text-slate-500">{i.people.length} {i.people.length === 1 ? "person" : "people"} {open === i.code ? "▴" : "▾"}</span>
            </button>
            {open === i.code && (
              <div className="mt-2 pl-5 text-xs text-slate-600 animate-fade">
                <p>{i.fix} {i.href && <Link href={i.href} className="font-medium text-brand-700 hover:underline">Go there</Link>}</p>
                <p className="mt-1.5 flex flex-wrap gap-1.5">{i.people.slice(0, 40).map((p: Any) => <Link key={p._id} href={`/hr/employees/${p._id}`} className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-700 hover:bg-brand-50">{p.name}{p.eid ? ` · ${p.eid}` : ""}</Link>)}{i.people.length > 40 && <span>and {i.people.length - 40} more</span>}</p>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
