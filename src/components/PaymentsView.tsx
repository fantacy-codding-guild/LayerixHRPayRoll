"use client";
import { useState } from "react";
import { api } from "@/lib/client";
import { Badge, Btn, Card, Empty, Input, Msg, PageHeader } from "./ui";
import { useApi, useSubmit, type Any } from "./hooks";
import { fmtDate, inr } from "@/lib/fmt";

// Finance view: approved reimbursements and loans -> payment batch (emailed to finance) -> mark paid with bank reference
export default function PaymentsView() {
  const { data, err, reload } = useApi<Any>("/api/payments");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const [ref, setRef] = useState<Record<string, string>>({});
  const { run, busy } = useSubmit();

  const free: Any[] = (data?.items ?? []).filter((i: Any) => !i.batch);
  const total = free.filter((i) => sel.has(i.id)).reduce((a, i) => a + i.amt, 0);
  const toggle = (id: string) => { const n = new Set(sel); n.has(id) ? n.delete(id) : n.add(id); setSel(n); };

  const make = () => run(async () => {
    setMsg({ err: "", ok: "" });
    try {
      const j = await api<Any>("/api/batches", "POST", { ids: [...sel] });
      setMsg({ err: "", ok: `Batch #${j.no} created. ${j.emailed ? `Emailed to ${j.recipients} recipient(s) with an Excel sheet.` : "No email was sent: add a finance email under Settings > Email."}` });
      setSel(new Set()); reload();
    } catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });
  const paid = (id: string) => run(async () => {
    setMsg({ err: "", ok: "" });
    try { await api(`/api/batches/${id}/paid`, "POST", { ref: ref[id] || "" }); setMsg({ err: "", ok: "Marked as paid. Employees have been notified." }); reload(); }
    catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });

  return (
    <>
      <PageHeader title="Payments" subtitle="Approved reimbursements and loans waiting to be paid." />
      <Msg err={err || msg.err} ok={msg.ok} />
      <Card flush title={`Approved and unpaid (${free.length})`}
        right={<Btn disabled={busy || !sel.size} onClick={make}>{sel.size ? `Create batch: ${inr(total)}` : "Select items"}</Btn>}>
        {free.map((i) => (
          <label key={i.id} className={`flex items-center gap-3 border-b border-slate-100 px-5 py-3 last:border-0 ${i.own ? "opacity-50" : ""}`}>
            <input type="checkbox" disabled={i.own} checked={sel.has(i.id)} onChange={() => toggle(i.id)} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
            <div className="flex-1"><p className="text-sm font-medium text-slate-900">{i.who} <span className="font-normal text-slate-400">{i.eid}</span></p><p className="text-xs text-slate-500">{i.label}: {i.detail}</p></div>
            {!i.hasBank && <Badge tone="amber">No bank details</Badge>}
            {i.own && <Badge tone="slate">Your own claim</Badge>}
            <span className="text-sm font-semibold text-slate-900">{inr(i.amt)}</span>
          </label>
        ))}
        {data && !free.length && <Empty title="Nothing to pay" text="Items appear here once HR has approved them." />}
      </Card>

      <Card className="mt-6" flush title="Batches">
        {(data?.batches ?? []).map((b: Any) => (
          <div key={b._id} className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-3 last:border-0">
            <div className="flex-1"><p className="text-sm font-medium text-slate-900">Batch #{b.no} <span className="font-normal text-slate-500">{b.items.length} item(s), {inr(b.total)}</span></p><p className="text-xs text-slate-500">Created by {b.bn} on {fmtDate(String(b.at).slice(0, 10))}</p></div>
            {b.st === "paid" ? <Badge tone="blue">Paid {fmtDate(b.on)} | {b.ref}{b.pbn ? ` | by ${b.pbn}` : ""}</Badge> : String(b.by) === data?.me ? (
              <span className="text-xs text-slate-500">Someone else marks this paid: you made the batch.</span>
            ) : (
              <div className="flex items-end gap-2">
                <div className="w-48"><Input label="Bank reference" value={ref[b._id] ?? ""} onChange={(e) => setRef({ ...ref, [b._id]: e.target.value })} /></div>
                <Btn disabled={busy || (ref[b._id] ?? "").length < 3} onClick={() => paid(b._id)}>Mark paid</Btn>
              </div>
            )}
          </div>
        ))}
        {data && !data.batches.length && <Empty title="No batches yet" />}
      </Card>
    </>
  );
}
