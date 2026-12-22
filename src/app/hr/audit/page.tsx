"use client";
import { useEffect, useState } from "react";
import { Badge, Card, Empty, Msg, PageHeader, btnCls, inputCls } from "@/components/ui";
import { useApi, type Any } from "@/components/hooks";

const ENT = ["", "employee", "payroll", "payslip", "company", "settings", "admin account", "leave", "reimb", "loan", "help", "payment", "attendance", "backup", "report", "account"];

export default function Page() {
  const [e, setE] = useState("");
  const [q, setQ] = useState("");
  const [dq, setDq] = useState("");
  const [page, setPage] = useState(1);
  useEffect(() => { const t = setTimeout(() => { setDq(q); setPage(1); }, 300); return () => clearTimeout(t); }, [q]);
  const { data, err } = useApi<Any>(`/api/audit?page=${page}&e=${encodeURIComponent(e)}&q=${encodeURIComponent(dq)}`);
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / 50));

  return (
    <>
      <PageHeader title="Audit log" subtitle="Who changed what, and when. Entries are kept for 400 days." />
      <Msg err={err} />
      <Card flush>
        <div className="flex flex-wrap gap-3 border-b border-slate-100 px-5 py-3">
          <select value={e} onChange={(x) => { setE(x.target.value); setPage(1); }} className={inputCls + " !w-48"}>{ENT.map((x) => <option key={x} value={x}>{x || "All areas"}</option>)}</select>
          <input value={q} onChange={(x) => setQ(x.target.value)} placeholder="Search person or detail" className={inputCls + " !w-64"} />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500"><tr><th className="px-5 py-3">When</th><th>Who</th><th>Action</th><th>What</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {(data?.items ?? []).map((a: Any) => (
                <tr key={a._id}>
                  <td className="whitespace-nowrap px-5 py-2.5 text-xs text-slate-500">{new Date(a.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</td>
                  <td className="whitespace-nowrap">{a.bn}</td>
                  <td><Badge tone={["delete", "reject", "unlock"].includes(a.a) ? "red" : ["create", "approve", "publish"].includes(a.a) ? "green" : "slate"}>{a.a}</Badge> <span className="text-xs text-slate-400">{a.e}</span></td>
                  <td className="py-2.5 pr-5 text-slate-700">{a.imp && <Badge tone="slate">From backup</Badge>} {a.sm}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {data && !data.items.length && <Empty title="No entries" />}
        </div>
        {data?.total > 50 && (
          <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3 text-sm text-slate-600">
            <span>Page {page} of {pages}</span>
            <div className="flex gap-2"><button disabled={page <= 1} onClick={() => setPage(page - 1)} className={btnCls("sec", "!py-1.5")}>Previous</button><button disabled={page >= pages} onClick={() => setPage(page + 1)} className={btnCls("sec", "!py-1.5")}>Next</button></div>
          </div>
        )}
      </Card>
    </>
  );
}
