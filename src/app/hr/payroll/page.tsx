"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../../../lib/client";
import { Btn, Card, Empty, Msg, PageHeader, Stat, btnCls, inputCls } from "../../../components/ui";
import { Icon } from "../../../components/icons";
import { monthName, short } from "../../../lib/fmt";
import type { Any } from "../../../lib/useMe";

const prevMonth = () => {
  const n = new Date();
  return new Date(Date.UTC(n.getFullYear(), n.getMonth() - 1, 1)).toISOString().slice(0, 7);
};

export default function Payroll() {
  const [m, setM] = useState(prevMonth());
  const [data, setData] = useState<{ slips: Any[]; total: number }>({ slips: [], total: 0 });
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const [pay, setPay] = useState("");
  const [pf, setPf] = useState("");

  const load = useCallback(async () => {
    try { setData(await api(`/api/payroll?m=${m}`)); }
    catch (e) { setMsg({ err: (e as Error).message, ok: "" }); }
  }, [m]);
  useEffect(() => { load(); }, [load]);

  async function run(fn: () => Promise<string>) {
    setMsg({ err: "", ok: "" });
    try { const ok = await fn(); setMsg({ err: "", ok }); await load(); }
    catch (e) { setMsg({ err: (e as Error).message, ok: "" }); }
  }
  const bulk = (b: object, done: string) => run(async () => { await api("/api/payroll/bulk", "POST", { m, ...b }); return done; });
  const missing = data.total - data.slips.length;
  const tot = useMemo(
    () => data.slips.reduce((a, s) => ({ gross: a.gross + (s.gross || 0), net: a.net + (s.net || 0), pub: a.pub + (s.pub ? 1 : 0) }), { gross: 0, net: 0, pub: 0 }),
    [data]
  );

  return (
    <>
      <PageHeader
        title="Payroll"
        subtitle={`Salary run for ${monthName(m)}`}
        actions={
          <>
            <input type="month" value={m} onChange={(e) => setM(e.target.value)} className={inputCls + " !w-44"} />
            <a href={`/api/payroll/export?m=${m}&format=xlsx`} className={btnCls("sec")}><Icon name="download" className="h-4 w-4" />Excel</a>
            <a href={`/api/payroll/export?m=${m}&format=csv`} className={btnCls("sec")}><Icon name="download" className="h-4 w-4" />CSV</a>
            <Link href="/hr/payroll/import" className={btnCls("sec")}><Icon name="upload" className="h-4 w-4" />Import attendance</Link>
            <Btn onClick={() => run(async () => { const r = await api<{ created: number }>("/api/payroll", "POST", { m }); return `${r.created} payslip(s) generated`; })}
              disabled={missing <= 0 && data.slips.length > 0}>
              Generate payslips{missing > 0 && data.slips.length > 0 ? ` (${missing} missing)` : ""}
            </Btn>
          </>
        }
      />
      <Msg err={msg.err} ok={msg.ok} />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Payslips" value={`${data.slips.length} / ${data.total}`} sub="Generated of eligible employees" />
        <Stat tone="slate" label="Total gross" value={short(tot.gross)} />
        <Stat tone="accent" label="Net payable" value={short(tot.net)} />
        <Stat tone="amber" label="Published to employees" value={`${tot.pub} / ${data.slips.length}`} />
      </div>

      <Card className="mt-6" title="Bulk actions" subtitle="Apply to every payslip of this month">
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Visibility</p>
            <div className="flex gap-2">
              <Btn variant="sec" onClick={() => bulk({ pub: true }, "All payslips published to employees")}>Publish all</Btn>
              <Btn variant="sec" onClick={() => bulk({ pub: false }, "All payslips unpublished")}>Unpublish all</Btn>
            </div>
          </div>
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Salary credit</p>
            <div className="flex flex-wrap items-center gap-2">
              <input type="date" value={pay} onChange={(e) => setPay(e.target.value)} className={inputCls + " !w-40"} />
              <Btn variant="sec" disabled={!pay} onClick={() => bulk({ payDate: pay }, "Salary date updated for all")}>Set date</Btn>
              <Btn variant="sec" onClick={() => bulk({ paid: true }, "All marked as credited")}>Mark credited</Btn>
            </div>
          </div>
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">PF deposit</p>
            <div className="flex flex-wrap items-center gap-2">
              <input type="date" value={pf} onChange={(e) => setPf(e.target.value)} className={inputCls + " !w-40"} />
              <Btn variant="sec" disabled={!pf} onClick={() => bulk({ pfDate: pf }, "PF date updated for all")}>Set date</Btn>
              <Btn variant="sec" onClick={() => bulk({ pfDone: true }, "All marked as PF deposited")}>Mark deposited</Btn>
            </div>
          </div>
        </div>
      </Card>

      <Card className="mt-6" flush title="Payslips" subtitle="Edit absent days, advance and tax, then save the row. Amounts recalculate automatically.">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs [&_td:first-child]:pl-4 [&_td]:px-2 [&_th:first-child]:pl-4 [&_th]:px-2 [&_td]:tabular-nums">
            <thead className="bg-slate-50 uppercase tracking-wider text-slate-500">
              <tr>
                <th className="py-3">Employee</th><th>Work days</th><th>Absent</th><th>CL</th><th>ML</th><th>Advance</th><th>Prof. tax</th>
                <th className="text-right">Gross</th><th className="text-right">PF</th><th className="text-right">Net</th>
                <th>Salary date</th><th>Cr.</th><th>PF date</th><th>Dep.</th><th>Pub.</th><th />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.slips.map((s) => <Row key={s._id} s={s} reload={load} setMsg={setMsg} />)}
            </tbody>
          </table>
          {!data.slips.length && <Empty title="No payslips for this month" text={'Click "Generate payslips" to create drafts for all employees.'} />}
        </div>
        <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
          Published payslips are locked. Untick &quot;Pub.&quot; to edit amounts, then publish again.
        </p>
      </Card>
    </>
  );
}

function Row({ s, reload, setMsg }: { s: Any; reload: () => void; setMsg: (m: { err: string; ok: string }) => void }) {
  const [f, setF] = useState({
    wd: String(s.wd), lop: String(s.lop || 0), cl: String(s.cl || 0), ml: String(s.ml || 0),
    adv: String(s.adv || 0), ptax: String(s.ptax || 0),
    payDate: s.payDate || "", paid: !!s.paid, pfDate: s.pfDate || "", pfDone: !!s.pfDone, pub: !!s.pub,
  });
  const locked = s.pub && f.pub;
  const num = (k: "wd" | "lop" | "cl" | "ml" | "adv" | "ptax", w = "w-14") => (
    <td className="py-2 pr-2">
      <input className={`${w} rounded-md border border-slate-300 px-1.5 py-1 text-xs disabled:bg-slate-100 disabled:text-slate-400`} type="number" min={0} step="0.5"
        disabled={locked} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
    </td>
  );
  const date = "rounded-md border border-slate-300 px-1.5 py-1 text-xs";

  async function save() {
    try {
      await api(`/api/payroll/${s._id}`, "PUT", {
        wd: Number(f.wd), lop: Number(f.lop), cl: Number(f.cl), ml: Number(f.ml), adv: Number(f.adv), ptax: Number(f.ptax),
        payDate: f.payDate, paid: f.paid, pfDate: f.pfDate, pfDone: f.pfDone, pub: f.pub,
      });
      setMsg({ err: "", ok: `Saved ${s.uid?.name}` });
      reload();
    } catch (e) { setMsg({ err: (e as Error).message, ok: "" }); }
  }

  return (
    <tr className="align-middle hover:bg-slate-50/70">
      <td className="whitespace-nowrap py-2"><p className="text-sm font-medium text-slate-900">{s.uid?.name}</p><p className="text-slate-400">{s.uid?.eid}</p></td>
      {num("wd")}{num("lop")}{num("cl")}{num("ml")}{num("adv", "w-20")}{num("ptax", "w-16")}
      <td className="text-right">{(s.gross || 0).toLocaleString("en-IN")}</td>
      <td className="text-right">{(s.pfE || 0).toLocaleString("en-IN")}</td>
      <td className="text-right text-sm font-semibold text-slate-900">{(s.net || 0).toLocaleString("en-IN")}</td>
      <td className="pl-3"><input type="date" className={date} value={f.payDate} onChange={(e) => setF({ ...f, payDate: e.target.value })} /></td>
      <td><input type="checkbox" className="h-4 w-4 rounded border-slate-300 text-brand-600" checked={f.paid} onChange={(e) => setF({ ...f, paid: e.target.checked })} /></td>
      <td><input type="date" className={date} value={f.pfDate} onChange={(e) => setF({ ...f, pfDate: e.target.value })} /></td>
      <td><input type="checkbox" className="h-4 w-4 rounded border-slate-300 text-brand-600" checked={f.pfDone} onChange={(e) => setF({ ...f, pfDone: e.target.checked })} /></td>
      <td><input type="checkbox" className="h-4 w-4 rounded border-slate-300 text-brand-600" checked={f.pub} onChange={(e) => setF({ ...f, pub: e.target.checked })} /></td>
      <td className="space-x-3 whitespace-nowrap pr-4">
        <button onClick={save} className="rounded-md bg-brand-600 px-3 py-1.5 font-medium text-white hover:bg-brand-700">Save</button>
        <a href={`/api/slips/${s._id}/pdf`} className="font-medium text-brand-600 hover:text-brand-700">PDF</a>
      </td>
    </tr>
  );
}
