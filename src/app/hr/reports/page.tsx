"use client";
import { useState } from "react";
import { api } from "@/lib/client";
import { Btn, Input } from "@/components/ui";
import { Badge, Card, Empty, Msg, PageHeader, btnCls, inputCls } from "@/components/ui";
import { Icon } from "@/components/icons";
import { useApi, type Any } from "@/components/hooks";
import { monthName } from "@/lib/fmt";

const TYPES: [string, string][] = [["register", "Payroll register"], ["pf", "PF contribution"], ["ecr", "PF ECR file"], ["esic", "ESIC contribution"], ["pt", "Professional tax"], ["tds", "TDS on salary"], ["tds24q", "Form 24Q (quarter)"], ["lwf", "LWF"], ["bonus", "Bonus"], ["gratuity", "Gratuity"], ["loans", "Loans outstanding"]];
const prev = () => { const n = new Date(); return new Date(Date.UTC(n.getFullYear(), n.getMonth() - 1, 1)).toISOString().slice(0, 7); };

export default function Page() {
  const [type, setType] = useState("register");
  const [m, setM] = useState(prev());
  const [tick, setTick] = useState(0);
  const { data, err } = useApi<Any>(`/api/reports?type=${type}&m=${m}&format=json`, [type, m, tick]);
  const dl = (f: string) => `/api/reports?type=${type}&m=${m}&format=${f}`;

  return (
    <>
      <PageHeader title="Statutory reports" subtitle={`${monthName(m)}. Download for filing or for your accountant.`}
        actions={
          <>
            <input type="month" value={m} onChange={(e) => setM(e.target.value)} className={inputCls + " !w-44"} />
            <a href={dl("xlsx")} className={btnCls("sec")}><Icon name="download" className="h-4 w-4" />Excel</a>
            <a href={dl("csv")} className={btnCls("sec")}><Icon name="download" className="h-4 w-4" />CSV</a>
            {type === "ecr" && <a href={dl("txt")} className={btnCls("pri")}><Icon name="download" className="h-4 w-4" />ECR text file</a>}
          </>
        } />
      <div className="mb-4 flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
        {TYPES.map(([k, l]) => <button key={k} onClick={() => setType(k)} className={`rounded-md px-3 py-1.5 text-sm font-medium ${type === k ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>{l}</button>)}
      </div>
      <Msg err={err} />
      {data?.warnings?.length > 0 && (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          <p className="font-medium">Fix before filing</p>
          <ul className="mt-1 list-disc pl-5 text-xs">{data.warnings.slice(0, 8).map((w: string) => <li key={w}>{w}</li>)}{data.warnings.length > 8 && <li>and {data.warnings.length - 8} more</li>}</ul>
        </div>
      )}
      {type === "tds24q" && <Challans m={m} onChange={() => setTick((t) => t + 1)} />}
      {type === "ecr" && <p className="mb-4 text-xs text-slate-500">The ECR text uses the EPFO field order with the #~# separator. Always run it through the EPFO portal&apos;s validation before uploading.</p>}
      <Card flush title={data?.title} right={data && <Badge tone="blue">{data.count} row(s)</Badge>}>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 uppercase tracking-wider text-slate-500"><tr>{(data?.headers ?? []).map((h: string) => <th key={h} className="whitespace-nowrap px-3 py-3">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">
              {(data?.rows ?? []).slice(0, 100).map((r: Any[], i: number) => <tr key={i} className="hover:bg-slate-50/70">{r.map((c, j) => <td key={j} className="whitespace-nowrap px-3 py-2">{typeof c === "number" ? c.toLocaleString("en-IN") : c}</td>)}</tr>)}
            </tbody>
          </table>
          {data && !data.rows.length && <Empty title="Nothing to report" text="Generate payslips for this month first, or pick another month." />}
        </div>
        {data?.count > 100 && <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">Showing the first 100 rows. Download the file for everything.</p>}
      </Card>
    </>
  );
}

/** TDS challans deposited, so Form 24Q can name them. */
function Challans({ m, onChange }: { m: string; onChange: () => void }) {
  const { data, reload } = useApi<Any>(`/api/challans?m=${m}`, [m]);
  const [f, setF] = useState({ m, amt: "", bsr: "", no: "", date: "" });
  const [msg, setMsg] = useState("");
  const add = async () => {
    setMsg("");
    try { await api("/api/challans", "POST", { ...f, amt: Number(f.amt) }); setF({ ...f, amt: "", no: "", date: "" }); reload(); onChange(); }
    catch (x) { setMsg((x as Error).message); }
  };
  const del = async (id: string) => { if (!window.confirm("Remove this challan?")) return; await api(`/api/challans/${id}`, "DELETE"); reload(); onChange(); };
  return (
    <Card className="mb-4" title="TDS challans this year" subtitle="Record each deposit (ITNS 281) so the 24Q rows carry its BSR code, serial number and date.">
      {msg && <p className="mb-2 text-sm text-red-700">{msg}</p>}
      <div className="grid gap-3 sm:grid-cols-6">
        <Input label="TDS for month" type="month" value={f.m} onChange={(e) => setF({ ...f, m: e.target.value })} />
        <Input label="Amount" type="number" min={1} value={f.amt} onChange={(e) => setF({ ...f, amt: e.target.value })} />
        <Input label="BSR code" value={f.bsr} maxLength={7} onChange={(e) => setF({ ...f, bsr: e.target.value })} />
        <Input label="Challan serial no" value={f.no} maxLength={5} onChange={(e) => setF({ ...f, no: e.target.value })} />
        <Input label="Deposited on" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        <div className="flex items-end"><Btn onClick={add} disabled={!f.amt || !f.bsr || !f.no || !f.date}>Add</Btn></div>
      </div>
      {(data?.items ?? []).length > 0 && (
        <table className="mt-4 w-full text-xs"><tbody className="divide-y divide-slate-100">
          {data.items.map((c: Any) => <tr key={c._id}><td className="py-1.5">{c.m}</td><td>Rs {Number(c.amt).toLocaleString("en-IN")}</td><td>BSR {c.bsr}</td><td>No {c.no}</td><td>{c.date}</td><td className="text-right"><button className="text-slate-400 hover:text-red-600" onClick={() => del(c._id)}>Remove</button></td></tr>)}
        </tbody></table>
      )}
    </Card>
  );
}
