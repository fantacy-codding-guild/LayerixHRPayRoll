"use client";
import { useState } from "react";
import { api } from "@/lib/client";
import { inr } from "@/lib/fmt";
import { Badge, Btn, Card, Input, Msg } from "./ui";
import { useApi, useSubmit, type Any } from "./hooks";
import { splitGross } from "@/lib/salary";

// Salary history and backdated revisions with arrears. Hidden for people who can't see this salary.
const sum = (x: Any) => (x?.basic || 0) + (x?.hra || 0) + (x?.ta || 0) + (x?.sp || 0);
const month = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 7);

export default function SalaryRevisions({ uid }: { uid: string }) {
  const { data, err, reload } = useApi<Any>(`/api/employees/${uid}/revisions`, [uid]);
  const { data: meta } = useApi<Any>("/api/meta");
  const [f, setF] = useState<Any | null>(null);
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const { run, busy } = useSubmit();
  if (err || !data) return null;

  const start = () => setF({ eff: month(), basic: String(data.now.basic), hra: String(data.now.hra), ta: String(data.now.ta), sp: String(data.now.sp), why: "" });
  const save = () => run(async () => {
    setMsg({ err: "", ok: "" });
    try {
      const r = await api<Any>(`/api/employees/${uid}/revisions`, "POST", { ...f, basic: Number(f.basic), hra: Number(f.hra), ta: Number(f.ta), sp: Number(f.sp) });
      setMsg({ err: "", ok: `Revision saved.${r.recalculated ? ` ${r.recalculated} draft payslip(s) recalculated.` : ""}${r.arrears ? ` Arrears of ${inr(r.arrears)} for ${r.months} paid month(s) will be on the next payslip.` : ""}` });
      setF(null); reload();
    } catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });

  return (
    <Card className="mt-6" title="Salary revisions" subtitle={`Current gross ${inr(sum(data.now))} a month`}
      right={!f && <Btn variant="sec" onClick={start}>Revise salary</Btn>}>
      <Msg err={msg.err} ok={msg.ok} />
      {f && (
        <div className="mb-5 rounded-lg border border-brand-100 bg-brand-50/40 p-4 animate-rise">
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Input label="From month" type="month" value={f.eff} onChange={(e) => setF({ ...f, eff: e.target.value })} />
            {(["basic", "hra", "ta", "sp"] as const).map((k) => <Input key={k} label={{ basic: "Basic", hra: "HRA", ta: "Travel", sp: "Special" }[k]} type="number" min={0} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />)}
            {meta?.pay
              ? <Input label="New gross" type="number" min={0} max={10000000} value={sum({ basic: +f.basic, hra: +f.hra, ta: +f.ta, sp: +f.sp }) || ""} hint="Typing here splits it"
                onChange={(e) => { const p = splitGross(Number(e.target.value), meta.pay.split); setF({ ...f, basic: String(p.basic), hra: String(p.hra), ta: String(p.ta), sp: String(p.sp) }); }} />
              : <div className="flex items-end text-sm text-slate-600">New gross <b className="ml-1 text-slate-900">{inr(sum({ basic: +f.basic, hra: +f.hra, ta: +f.ta, sp: +f.sp }))}</b></div>}
          </div>
          <Input label="Reason (on the record)" value={f.why} onChange={(e) => setF({ ...f, why: e.target.value })} placeholder="Annual increment" maxLength={200} />
          <p className="mt-2 text-xs text-slate-500">Starting in a past month? Draft payslips are recalculated; published or locked months get the difference as arrears on the next payslip.</p>
          <div className="mt-3 flex gap-2"><Btn disabled={busy} onClick={save}>Save revision</Btn><Btn variant="ghost" onClick={() => setF(null)}>Cancel</Btn></div>
        </div>
      )}
      {!data.items.length ? <p className="text-sm text-slate-500">No revisions yet.</p> : (
        <ol className="relative space-y-4 border-l border-slate-200 pl-5">
          {data.items.map((r: Any) => (
            <li key={r._id} className="relative">
              <span className="absolute -left-[26px] top-1.5 h-2.5 w-2.5 rounded-full bg-brand-500 ring-4 ring-white" />
              <p className="text-sm text-slate-900"><b>{r.eff}</b>: {inr(sum(r.old))} → {inr(sum(r.now))}
                {sum(r.now) > sum(r.old) && <span className="ml-1 text-xs text-accent-700">+{Math.round(((sum(r.now) - sum(r.old)) / Math.max(1, sum(r.old))) * 1000) / 10}%</span>}
                {r.arrTotal > 0 && <> <Badge tone={r.paidIn ? "green" : "gold"}>{r.paidIn ? `Arrears ${inr(r.arrTotal)} paid in ${r.paidIn}` : `Arrears ${inr(r.arrTotal)} due`}</Badge></>}</p>
              <p className="text-xs text-slate-500">{r.why ? `${r.why} · ` : ""}by {r.bn}</p>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
