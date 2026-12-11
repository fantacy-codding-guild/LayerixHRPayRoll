"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { Badge, Card } from "./ui";

type Col = { name: string; docs: number; dataBytes: number | null; storageBytes: number | null; indexBytes: number | null };
type S = {
  limitBytes: number; usedBytes: number; dataBytes: number; indexBytes: number; freeBytes: number; docs: number;
  cols: Col[]; employees: number; monthlyBytes: number; yearsLeft: number | null;
};

const size = (b: number | null | undefined) =>
  b == null ? "n/a" : b >= 1048576 ? `${(b / 1048576).toFixed(2)} MB` : b >= 1024 ? `${(b / 1024).toFixed(1)} KB` : `${Math.round(b)} B`;

const label: Record<string, string> = { users: "Users (HR and employees)", payslips: "Payslips", companies: "Company" };

// Shown in the dashboard footer, which only HR administrators and MD/owner accounts can open
export default function StorageCard() {
  const [s, setS] = useState<S | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api<S>("/api/storage").then(setS).catch((e) => setErr(e.message)); }, []);

  if (err) return <p className="mt-8 text-xs text-slate-400">Storage details unavailable: {err}</p>;
  if (!s) return null;

  const pct = (s.usedBytes / s.limitBytes) * 100;
  const level = pct < 60 ? ["Healthy", "green", "bg-accent-500"] : pct < 85 ? ["Watch", "amber", "bg-amber-500"] : ["Almost full", "red", "bg-red-600"];
  const years = s.yearsLeft == null ? null : s.yearsLeft > 100 ? "more than 100 years" : s.yearsLeft >= 1 ? `about ${Math.round(s.yearsLeft)} years` : `about ${Math.max(1, Math.round(s.yearsLeft * 12))} months`;

  return (
    <footer className="mt-8">
      <Card title="Database storage" subtitle="MongoDB Atlas free plan, 512 MB"
        right={<Badge tone={level[1] as "green" | "amber" | "red"}>{level[0]}</Badge>}>
        <div className="flex items-end justify-between text-sm">
          <p><span className="text-2xl font-semibold text-slate-900">{size(s.usedBytes)}</span> <span className="text-slate-500">used of {size(s.limitBytes)}</span></p>
          <p className="font-medium text-slate-700">{pct < 0.1 ? "<0.1" : pct.toFixed(1)}%</p>
        </div>
        <div className="mt-2 h-3 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
          <div className={`h-full rounded-full ${level[2]}`} style={{ width: `${Math.max(pct, 0.8)}%` }} />
        </div>

        <dl className="mt-5 grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
          {[["Free space", size(s.freeBytes)], ["Data", size(s.dataBytes)], ["Indexes", size(s.indexBytes)], ["Documents", s.docs.toLocaleString("en-IN")]].map(([k, v]) => (
            <div key={k}><dt className="text-xs text-slate-500">{k}</dt><dd className="mt-0.5 font-semibold text-slate-900">{v}</dd></div>
          ))}
        </dl>

        <div className="mt-5 overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 uppercase tracking-wider text-slate-500">
              <tr><th className="px-3 py-2">Collection</th><th className="text-right">Documents</th><th className="text-right">Data</th><th className="text-right">Indexes</th><th className="px-3 text-right">Storage</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {s.cols.map((c) => (
                <tr key={c.name}>
                  <td className="px-3 py-2 font-medium text-slate-800">{label[c.name] ?? c.name}</td>
                  <td className="text-right">{c.docs.toLocaleString("en-IN")}</td>
                  <td className="text-right">{size(c.dataBytes)}</td>
                  <td className="text-right">{size(c.indexBytes)}</td>
                  <td className="px-3 text-right">{size(c.storageBytes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="mt-4 text-sm text-slate-600">
          With {s.employees} paid employee(s), payroll adds roughly <b>{size(s.monthlyBytes)}</b> per month
          {years && <>; at that pace the free space lasts {years}</>}. This is an estimate.
        </p>
        <p className="mt-1 text-xs text-slate-400">Counts this database only. Other databases on the same Atlas cluster share the 512 MB, and the Atlas dashboard shows the official figure.</p>
      </Card>
    </footer>
  );
}
