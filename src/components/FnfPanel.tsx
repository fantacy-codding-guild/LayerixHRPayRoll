"use client";
import { useState } from "react";
import { api } from "@/lib/client";
import { fmtDate, inr } from "@/lib/fmt";
import { Badge, Btn, Card, Input, Msg, inputCls } from "./ui";
import { useApi, useSubmit, type Any } from "./hooks";

// Full and final settlement for someone who is leaving. Hidden until a last working day is set.
export default function FnfPanel({ uid }: { uid: string }) {
  const { data, err, reload } = useApi<Any>(`/api/fnf/${uid}`, [uid]);
  const [lines, setLines] = useState<Any[] | null>(null);
  const [notice, setNotice] = useState({ days: "0", by: "emp" });
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const { run, busy } = useSubmit();
  if (err || !data) return null;

  const f = data.fnf;
  const L: Any[] = lines ?? f.lines;
  const draft = f.st === "draft" || f.st === "new";
  const earn = L.filter((l) => l.t === "e").reduce((a, l) => a + (Number(l.a) || 0), 0);
  const ded = L.filter((l) => l.t === "d").reduce((a, l) => a + (Number(l.a) || 0), 0);
  const set = (i: number, p: Any) => setLines(L.map((l, j) => (j === i ? { ...l, ...p, auto: false } : l)));
  const act = (fn: () => Promise<string>) => run(async () => { setMsg({ err: "", ok: "" }); try { setMsg({ err: "", ok: await fn() }); setLines(null); reload(); } catch (x) { setMsg({ err: (x as Error).message, ok: "" }); } });
  const save = (refresh = false) => act(async () => {
    await api(`/api/fnf/${uid}`, "PUT", refresh ? { refresh: true, notice: { days: Number(notice.days) || 0, by: notice.by }, lines: L.filter((l) => !l.auto) } : { lines: L.map((l) => ({ ...l, a: Number(l.a) || 0 })) });
    return refresh ? "Worked out again from the record." : "Settlement saved as a draft. Someone else approves it.";
  });

  return (
    <Card className="mt-6" title="Full and final settlement" subtitle={`Last working day ${fmtDate(data.emp.lwd)} · paid with the ${data.m} payslip`}
      right={<span className="flex items-center gap-2"><Badge tone={f.st === "approved" ? "green" : f.st === "paid" ? "blue" : "gold"}>{f.st === "new" ? "Not saved" : f.st === "approved" ? `Approved by ${f.okBn}` : f.st}</Badge>
        <a href={`/api/fnf/${uid}/pdf`} target="_blank" rel="noopener" className="text-sm font-medium text-brand-700 hover:underline">Statement PDF</a></span>}>
      <Msg err={msg.err} ok={msg.ok} />
      {draft && (
        <div className="mb-4 flex flex-wrap items-end gap-3 rounded-lg bg-slate-50 p-3">
          <Input label="Notice days short" type="number" min={0} value={notice.days} onChange={(e) => setNotice({ ...notice, days: e.target.value })} className="!w-28" />
          <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Cut short by</span>
            <select className={`${inputCls} !w-52`} value={notice.by} onChange={(e) => setNotice({ ...notice, by: e.target.value })}><option value="emp">The employee (recover)</option><option value="er">The company (pay in lieu)</option></select></label>
          <Btn variant="sec" disabled={busy} onClick={() => save(true)}>Work it out from the record</Btn>
        </div>
      )}
      <table className="w-full text-sm">
        <thead><tr className="text-xs text-slate-500"><th className="py-1.5 text-left font-medium">Item</th><th className="w-28 text-left font-medium">Type</th><th className="w-36 text-right font-medium">Amount</th>{draft && <th className="w-10" />}</tr></thead>
        <tbody>
          {L.map((l, i) => (
            <tr key={i} className="border-t border-slate-100 align-top">
              <td className="py-2 pr-2">{draft ? <input className={`${inputCls} !py-1`} value={l.n} onChange={(e) => set(i, { n: e.target.value })} /> : l.n}
                {l.why && <p className="mt-0.5 text-xs text-slate-500">{l.why}</p>}</td>
              <td className="py-2">{draft ? <select className={`${inputCls} !py-1`} value={l.t} onChange={(e) => set(i, { t: e.target.value })}><option value="e">Pay</option><option value="d">Recover</option></select> : l.t === "e" ? "Pay" : "Recover"}</td>
              <td className="py-2 text-right">{draft ? <input type="number" min={0} className={`${inputCls} !py-1 text-right`} value={l.a} onChange={(e) => set(i, { a: e.target.value })} /> : <span className={l.t === "d" ? "text-red-700" : ""}>{l.t === "d" ? "-" : ""}{inr(l.a)}</span>}</td>
              {draft && <td className="py-2 text-right"><button className="text-xs text-slate-400 hover:text-red-600" onClick={() => setLines(L.filter((_, j) => j !== i))} aria-label="Remove line">✕</button></td>}
            </tr>
          ))}
        </tbody>
        <tfoot><tr className="border-t-2 border-slate-200 font-semibold"><td className="py-2">Net settlement</td><td /><td className="py-2 text-right">{inr(earn - ded)}</td>{draft && <td />}</tr></tfoot>
      </table>
      <div className="mt-4 flex flex-wrap gap-2">
        {draft && <Btn variant="ghost" onClick={() => setLines([...L, { k: `x${Date.now()}`, n: "", t: "e", a: 0 }])}>Add a line</Btn>}
        {draft && <Btn disabled={busy} onClick={() => save(false)}>Save draft</Btn>}
        {f.st === "draft" && <Btn variant="sec" disabled={busy} onClick={() => act(async () => { await api(`/api/fnf/${uid}`, "POST", { ok: true }); return "Approved. It is added to the final payslip (generate or sync that month)."; })}>Approve</Btn>}
        {f.st === "approved" && <Btn variant="ghost" disabled={busy} onClick={() => act(async () => { await api(`/api/fnf/${uid}`, "POST", { ok: false }); return "Reopened as a draft."; })}>Reopen</Btn>}
      </div>
      {data.finalSlip && <p className="mt-3 text-xs text-slate-500">Final payslip ({data.m}): gross {inr(data.finalSlip.gross)}, net {inr(data.finalSlip.net)}{data.finalSlip.pub ? ", published" : ", draft"}.</p>}
    </Card>
  );
}
