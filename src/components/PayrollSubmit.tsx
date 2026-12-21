"use client";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/client";
import { inr, monthName } from "@/lib/fmt";
import { Badge, Btn, Card, inputCls } from "./ui";
import { useApi, useSubmit, type Any } from "./hooks";

export const SUB_TONE: Record<string, "amber" | "green" | "red" | "slate" | "sapphire"> = { submitted: "amber", confirmed: "sapphire", settled: "green", returned: "red", withdrawn: "slate" };

/**
 * Phase 6: send a branch's month to Finance. One row per branch with draft payslips; the history of this month's
 * submissions below, with Finance's answer. While a branch is with Finance its payslips can't be changed.
 */
export default function PayrollSubmit({ m, tick, onChange }: { m: string; tick: number; onChange: () => void }) {
  const { data, reload } = useApi<Any>(`/api/paysubs?m=${m}`, [m, tick]);
  const { run, busy } = useSubmit();
  const [pick, setPick] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState({ err: "", ok: "" });
  if (!data) return null;
  const draftUnits = data.units.filter((x: Any) => x.draft > 0);
  if (!data.units.length && !data.subs.length) return null;

  const submit = (unit: string, name: string) => run(async () => {
    try {
      await api("/api/paysubs", "POST", { m, unit, note: note || undefined });
      setMsg({ err: "", ok: `${name}: sent to Finance. Its payslips are frozen until Finance answers.` });
      setPick(null); setNote(""); reload(); onChange();
    } catch (e) { setMsg({ err: (e as Error).message, ok: "" }); }
  });
  const withdraw = (id: string) => run(async () => {
    try { await api(`/api/paysubs/${id}`, "POST", { action: "withdraw" }); setMsg({ err: "", ok: "Withdrawn: the payslips can be changed again." }); reload(); onChange(); }
    catch (e) { setMsg({ err: (e as Error).message, ok: "" }); }
  });

  return (
    <Card className="mt-6" title="Send to Finance"
      subtitle={data.finFlow ? "Finance confirms payroll here: payslips are published when Finance confirms." : "Optional here: Finance can check a branch's payroll before it is published."}
      right={<Link href="/hr/payroll-review" className="text-xs font-medium text-brand-700 hover:underline">Finance review</Link>}>
      {msg.err && <p className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 animate-fade">{msg.err}</p>}
      {msg.ok && <p className="mb-3 rounded-lg border border-accent-100 bg-accent-50 px-3 py-2 text-sm text-accent-700 animate-fade">{msg.ok}</p>}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {data.units.map((x: Any) => (
          <div key={x.key} className={`rounded-lg border p-3 transition ${pick === x.key ? "border-brand-300 bg-brand-50/40" : "border-slate-200"}`}>
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold text-slate-900">{x.name}</p>
              {x.draft > 0 ? <Badge tone="amber">{x.draft} draft</Badge> : x.withFin > 0 ? <Badge tone="sapphire">With Finance</Badge> : <Badge tone="green">Done</Badge>}
            </div>
            <p className="mt-1 text-xs text-slate-500">{x.withFin} with Finance · {x.pub} published</p>
            {x.draft > 0 && !data.locked && (pick === x.key ? (
              <div className="mt-2 space-y-2 animate-fade">
                <input className={inputCls} placeholder="Note for Finance (optional)" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
                <div className="flex gap-2">
                  <Btn disabled={busy} onClick={() => submit(x.key, x.name)}>{busy ? "Checking…" : "Submit"}</Btn>
                  <Btn variant="ghost" onClick={() => setPick(null)}>Cancel</Btn>
                </div>
                <p className="text-[11px] text-slate-500">The pre-payroll check runs first: anything marked “to fix” stops it.</p>
              </div>
            ) : <Btn variant="sec" className="mt-2 w-full" onClick={() => { setPick(x.key); setMsg({ err: "", ok: "" }); }}>Submit to Finance</Btn>)}
          </div>
        ))}
      </div>
      {data.all && draftUnits.length > 1 && !data.locked && (
        <p className="mt-3 text-xs text-slate-500">Company-wide? <button type="button" disabled={busy} className="font-medium text-brand-700 hover:underline" onClick={() => submit("all", "All branches")}>Submit every branch together</button></p>
      )}

      {data.subs.length > 0 && (
        <div className="mt-5">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">{monthName(m)}: submissions</p>
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {data.subs.map((s: Any) => (
              <li key={s._id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
                <Badge tone={SUB_TONE[s.st] ?? "slate"}>{s.label}</Badge>
                <span className="font-medium text-slate-800">{s.unit}</span>
                <span className="text-slate-500">{s.n} people · net {inr(s.totals?.net)}</span>
                <span className="text-xs text-slate-400">by {s.bn}{s.dbn ? ` · ${s.st === "withdrawn" ? "withdrawn" : "answered"} by ${s.dbn}` : ""}</span>
                {s.why && <span className="w-full text-xs text-red-700">Reason: {s.why}</span>}
                <span className="ml-auto flex gap-2">
                  <Link href={`/hr/payroll-review?id=${s._id}`} className="text-xs font-medium text-brand-700 hover:underline">Open</Link>
                  {s.st === "submitted" && <button type="button" disabled={busy} onClick={() => withdraw(s._id)} className="text-xs font-medium text-slate-600 hover:text-red-700">Withdraw</button>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
