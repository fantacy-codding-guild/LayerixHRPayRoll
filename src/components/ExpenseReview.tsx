"use client";
import { useState } from "react";
import { api } from "@/lib/client";
import { Badge, Btn, inputCls } from "./ui";
import { useSubmit, type Any } from "./hooks";
import { fmtDate, inr } from "@/lib/fmt";

const FLAG: Record<string, string> = {
  over_daily: "Over daily limit", over_monthly: "Over monthly limit", duplicate: "Possible duplicate bill",
  weekend_holiday: "Weekend / holiday", late: "Claimed late", missing_receipt: "Receipt missing", on_leave: "On leave that day",
};
type Dec = { action: "approve" | "reduce" | "reject"; amount: string; note: string };

/** Lines of an expense claim with flags and receipts; when the viewer can act, per-line approve / reduce / reject. */
export default function ExpenseReview({ r, canAct, onDone, onMsg }: { r: Any; canAct: boolean; onDone: () => void; onMsg: (m: { err: string; ok: string }) => void }) {
  const lines: Any[] = r.d?.lines ?? [];
  const [dec, setDec] = useState<Record<string, Dec>>({});
  const [note, setNote] = useState("");
  const { run, busy } = useSubmit();
  const get = (id: string): Dec => dec[id] ?? { action: "approve", amount: "", note: "" };
  const set = (id: string, p: Partial<Dec>) => setDec({ ...dec, [id]: { ...get(id), ...p } });
  const after = (l: Any) => { const d = get(l.id); const cur = l.apSt === "rejected" ? 0 : l.apAmt ?? l.amount; return d.action === "reject" ? 0 : d.action === "reduce" && d.amount !== "" ? Number(d.amount) : cur; };
  const total = lines.reduce((a, l) => a + after(l), 0);

  const send = (decision: "approved" | "rejected") => run(async () => {
    onMsg({ err: "", ok: "" });
    try {
      const payload = Object.entries(dec).filter(([, d]) => d.action !== "approve").map(([id, d]) => ({ id, action: d.action, note: d.note, ...(d.action === "reduce" ? { amount: Number(d.amount) } : {}) }));
      const j = await api<Any>(`/api/expenses/${r._id}/review`, "POST", { decision, note, lines: decision === "approved" ? payload : [] });
      onMsg({ err: "", ok: decision === "approved" ? `Approved ${inr(j.apAmt)}.` : "Claim rejected." });
      onDone();
    } catch (x) { onMsg({ err: (x as Error).message, ok: "" }); }
  });

  return (
    <div className="mt-3 rounded-lg border border-slate-200">
      <table className="w-full text-left text-xs">
        <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500"><tr><th className="px-3 py-2">Line</th><th>Claimed</th><th>Now</th>{canAct && <th className="px-3">Your decision</th>}</tr></thead>
        <tbody className="divide-y divide-slate-100">
          {lines.map((l) => {
            const d = get(l.id);
            return (
              <tr key={l.id} className="align-top">
                <td className="px-3 py-2">
                  <p className="font-medium text-slate-800">{l.catName} · {fmtDate(l.date)}</p>
                  <p className="text-slate-500">{l.kind === "per_km" ? `${l.km} km × ${inr(l.rate)}` : l.kind === "per_day" ? `Food ${l.foodProvided ? "provided" : "not provided"}` : ""}{l.from && ` ${l.from} → ${l.to}`}{l.item && ` ${l.item}`}{l.billNo && ` · bill ${l.billNo}`}{l.reason && ` · ${l.reason}`}</p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {(l.flags ?? []).map((x: string) => <Badge key={x} tone="amber">{FLAG[x] ?? x}</Badge>)}
                    {l.taxTreatment === "taxable_allowance" && <Badge tone="plum">Taxable allowance</Badge>}
                    {(l.receipts ?? []).map((f: Any) => <a key={f.id} href={`/api/expenses/receipts/${f.id}`} target="_blank" rel="noreferrer" className="text-sapphire-600 underline">{f.name}</a>)}
                  </div>
                </td>
                <td className="py-2">{inr(l.amount)}</td>
                <td className="py-2">{l.apSt === "rejected" ? <Badge tone="red">Rejected</Badge> : l.apSt === "reduced" ? <Badge tone="amber">{inr(l.apAmt)}</Badge> : inr(l.apAmt ?? l.amount)}</td>
                {canAct && (
                  <td className="space-y-1 px-3 py-2">
                    <select value={d.action} disabled={l.apSt === "rejected"} onChange={(e) => set(l.id, { action: e.target.value as Dec["action"] })} className={inputCls + " !py-1 !text-xs"}>
                      <option value="approve">Approve</option><option value="reduce">Approve less</option><option value="reject">Reject line</option>
                    </select>
                    {d.action === "reduce" && <input type="number" min={0} step="0.01" placeholder="Amount" value={d.amount} onChange={(e) => set(l.id, { amount: e.target.value })} className={inputCls + " !py-1 !text-xs"} />}
                    {d.action !== "approve" && <input placeholder="Reason (required)" value={d.note} onChange={(e) => set(l.id, { note: e.target.value })} className={inputCls + " !py-1 !text-xs"} />}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {canAct && (
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 bg-ivory/60 px-3 py-2">
          <input placeholder="Note to the employee (required to reject)" value={note} onChange={(e) => setNote(e.target.value)} className={inputCls + " !w-auto flex-1 !py-1.5 !text-xs"} />
          <span className="text-xs text-slate-600">Approving <b>{inr(total)}</b> of {inr(r.d.amt)}</span>
          <Btn className="!py-1.5" disabled={busy || total <= 0} onClick={() => send("approved")}>Approve</Btn>
          <Btn variant="sec" className="!py-1.5" disabled={busy} onClick={() => send("rejected")}>Reject claim</Btn>
        </div>
      )}
    </div>
  );
}
