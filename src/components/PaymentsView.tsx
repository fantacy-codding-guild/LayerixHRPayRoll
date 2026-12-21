"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/client";
import { Badge, Btn, Card, Empty, Input, Msg, PageHeader, Stat, inputCls } from "./ui";
import { Icon } from "./icons";
import { useApi, useSubmit, type Any } from "./hooks";
import { fmtDate, inr } from "@/lib/fmt";

// Payments: the payables ledger. Approved claims, loans and published salaries wait here, are prepared into a batch by one
// person, released by another (two-step login), and settled with the bank's reference. Failed lines come back to the queue.

const TABS = [
  { k: "approved", label: "To pay" },
  { k: "held", label: "On hold" },
  { k: "inflight", label: "In batches" },
  { k: "paid", label: "Paid" },
  { k: "people", label: "By person" },
] as const;
type Tab = (typeof TABS)[number]["k"];
const SOURCES = [["", "All"], ["salary", "Salary"], ["expense", "Expenses"], ["reimbursement", "Reimbursements"], ["loan", "Loans"]] as const;
const MODES = ["NEFT", "IMPS", "RTGS", "UPI", "cheque"];
const SRC_TONE: Record<string, "blue" | "sapphire" | "plum" | "gold"> = { salary: "blue", expense: "sapphire", reimbursement: "plum", loan: "gold" };
const BATCH_STEPS = ["prepared", "released", "paid"];

export default function PaymentsView() {
  const { data, err, reload } = useApi<Any>("/api/payables");
  const [tab, setTab] = useState<Tab>("approved");
  const [src, setSrc] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState("NEFT");
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const [open, setOpen] = useState<string | null>(null); // batch whose bank result is being recorded
  const { run, busy } = useSubmit();

  const items: Any[] = useMemo(() => data?.items ?? [], [data]);
  const can = data?.can ?? {};
  const t = data?.totals ?? {};
  const sum = (...k: string[]) => k.reduce((a, s) => ({ n: a.n + (t[s]?.n ?? 0), amt: a.amt + (t[s]?.amt ?? 0) }), { n: 0, amt: 0 });
  const inTab = (i: Any) => (tab === "inflight" ? i.status === "batched" || i.status === "released" : i.status === tab);
  const shown = items.filter((i) => inTab(i) && (!src || i.source === src));
  const selectable = (i: Any) => (tab === "approved" || tab === "held") && !i.own && !!can.prepare;
  const picked = shown.filter((i) => sel.has(i.id));
  const pickedTotal = picked.reduce((a, i) => a + i.amount, 0);
  const pickable = shown.filter(selectable);
  const allOn = pickable.length > 0 && pickable.every((i) => sel.has(i.id));
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleAll = () => setSel(allOn ? new Set() : new Set(pickable.map((i) => i.id)));

  const act = (fn: () => Promise<string>) => run(async () => {
    setMsg({ err: "", ok: "" });
    try { const ok = await fn(); setMsg({ err: "", ok }); setSel(new Set()); reload(); }
    catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });
  const prepare = () => act(async () => {
    const j = await api<Any>("/api/batches", "POST", { ids: picked.map((i) => i.id), mode });
    return `Batch #${j.no} prepared: ${j.n} payment(s), ${inr(j.total)}. Someone else must now release it.${j.emailed ? " Finance has been emailed the totals." : ""}`;
  });
  const hold = (on: boolean) => act(async () => {
    const reason = on ? window.prompt("Why hold these payments? (kept in their history)") ?? "" : "";
    if (on && reason.trim().length < 3) throw new Error("A reason is needed to hold payments.");
    const j = await api<Any>("/api/payables/hold", "POST", { ids: picked.map((i) => i.id), hold: on, reason });
    return on ? `${j.n} payment(s) on hold.` : `${j.n} payment(s) back in the queue.`;
  });

  return (
    <>
      <PageHeader title="Payments" subtitle="Everything approved for payment, from claim to bank credit. One person prepares a batch; another releases it." />
      <Msg err={err || msg.err} ok={msg.ok} />
      {data && can.release && !data.mfa && (
        <div className="mb-5 flex animate-fade items-center gap-3 rounded-xl border border-gold-300 bg-gold-50 px-4 py-3 text-sm text-gold-700">
          <Icon name="lock" className="h-4 w-4 shrink-0" />
          <span className="flex-1">Releasing payments and downloading bank files need a two-step-login session.</span>
          <Link href={data.security} className="font-medium underline underline-offset-2">Turn it on</Link>
        </div>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Waiting to be paid" value={inr(sum("approved").amt)} sub={`${sum("approved").n} payment(s)`} tone="brand" />
        <Stat label="On hold" value={inr(sum("held").amt)} sub={`${sum("held").n} payment(s)`} tone="gold" />
        <Stat label="In batches" value={inr(sum("batched", "released").amt)} sub={`${sum("batched").n} prepared, ${sum("released").n} released`} tone="sapphire" />
        <Stat label="Paid" value={inr(sum("paid").amt)} sub={`${sum("paid").n} payment(s)`} tone="accent" />
      </div>

      <Card flush>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
          <div role="tablist" aria-label="Payment status" className="inline-flex rounded-lg bg-slate-100 p-1">
            {TABS.map((x) => (
              <button key={x.k} role="tab" aria-selected={tab === x.k} onClick={() => { setTab(x.k); setSel(new Set()); }}
                className={`rounded-md px-3 py-1.5 text-sm font-medium ${tab === x.k ? "bg-white text-brand-800 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}>
                {x.label}
                {x.k !== "people" && <span className="ml-1.5 text-xs tabular-nums text-slate-400">{x.k === "inflight" ? sum("batched", "released").n : sum(x.k).n}</span>}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5" aria-label="Filter by type">
            {SOURCES.map(([k, l]) => (
              <button key={k} aria-pressed={src === k} onClick={() => setSrc(k)}
                className={`rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset ${src === k ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-slate-600 ring-slate-200 hover:ring-brand-300"}`}>{l}</button>
            ))}
          </div>
        </div>

        {tab === "people" && <People rows={data?.people ?? []} />}
        {tab !== "people" && pickable.length > 0 && (
          <label className="flex items-center gap-3 border-b border-slate-100 bg-slate-50/60 px-5 py-2 text-xs font-medium text-slate-500">
            <input type="checkbox" checked={allOn} onChange={toggleAll} className="h-4 w-4 rounded border-slate-300 text-brand-600" /> Select all shown
          </label>
        )}
        <ul hidden={tab === "people"}>
          {shown.map((i) => (
            <li key={i.id} className={`flex items-start gap-3 border-b border-slate-100 px-5 py-3 last:border-0 hover:bg-brand-50/40 ${sel.has(i.id) ? "bg-brand-50/60" : ""}`}>
              {selectable(i)
                ? <input type="checkbox" aria-label={`Select ${i.who}`} checked={sel.has(i.id)} onChange={() => toggle(i.id)} className="mt-1 h-4 w-4 rounded border-slate-300 text-brand-600" />
                : <span className="w-4" />}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-slate-900">{i.who ?? "Unknown"} <span className="font-normal text-slate-400">{i.eid}</span></p>
                <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                  <Badge tone={SRC_TONE[i.source] ?? "slate"}>{i.kind}</Badge>
                  <span>{i.label}</span>
                  {i.dueDate && i.status !== "paid" && <span>· due {fmtDate(i.dueDate)}</span>}
                  {i.lineRef && <span className="font-mono">· {i.lineRef}</span>}
                  {i.status === "paid" && <span>· paid {fmtDate(i.paidOn)}{i.utr ? ` · ref ${i.utr}` : ""}</span>}
                </p>
                {i.failReason && i.status === "approved" && <p className="mt-1 text-xs text-red-700">Last attempt failed: {i.failReason}</p>}
                {i.holdReason && i.status === "held" && <p className="mt-1 text-xs text-gold-700">On hold: {i.holdReason}</p>}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <span className="text-sm font-semibold tabular-nums text-slate-900">{inr(i.amount)}</span>
                <span className="flex gap-1">
                  {!i.hasBank && i.status !== "paid" && <Badge tone="amber">No bank details</Badge>}
                  {i.own && <Badge tone="slate">Your own</Badge>}
                  {(i.status === "batched" || i.status === "released") && <Badge tone={i.status === "released" ? "sapphire" : "slate"}>{i.status === "released" ? "Released" : "Prepared"}</Badge>}
                </span>
              </div>
            </li>
          ))}
        </ul>
        {data && tab !== "people" && !shown.length && <Empty title={tab === "approved" ? "Nothing waiting to be paid" : "Nothing here"} text={tab === "approved" ? "Approved claims, loans and published salaries appear here." : undefined} />}
        {!data && !err && <p className="px-5 py-10 text-center text-sm text-slate-400">Loading payments…</p>}
      </Card>

      {picked.length > 0 && (
        <div className="sticky bottom-4 z-10 mt-4 flex animate-rise flex-wrap items-center gap-3 rounded-xl border border-brand-200 bg-white/95 px-5 py-3 shadow-lg backdrop-blur">
          <p className="flex-1 text-sm text-slate-700"><span className="font-semibold text-slate-900">{picked.length}</span> selected · <span className="font-semibold tabular-nums text-brand-800">{inr(pickedTotal)}</span></p>
          {tab === "approved" ? (
            <>
              <label className="flex items-center gap-2 text-xs text-slate-500">Mode
                <select value={mode} onChange={(e) => setMode(e.target.value)} className={`${inputCls} w-28 py-1.5`}>{MODES.map((m) => <option key={m}>{m}</option>)}</select>
              </label>
              <Btn variant="sec" disabled={busy} onClick={() => hold(true)}>Hold</Btn>
              <Btn disabled={busy} onClick={prepare}>Prepare batch</Btn>
            </>
          ) : (
            <Btn disabled={busy} onClick={() => hold(false)}>Take off hold</Btn>
          )}
        </div>
      )}

      <Card className="mt-6" flush title="Batches" subtitle="Prepared, then released by someone else, then settled with the bank's reference.">
        {(data?.batches ?? []).map((b: Any) => (
          <BatchRow key={b._id} b={b} me={data.me} can={can} busy={busy} open={open === b._id} setOpen={(v) => setOpen(v ? b._id : null)}
            items={items.filter((i) => i.batchId === b._id)} act={act} />
        ))}
        {data && !data.batches.length && <Empty title="No batches yet" text="Select payments above and prepare a batch." />}
      </Card>
    </>
  );
}

/** Salary and claims side by side, paid and pending apart: a claim never sits inside salary, so nothing is paid twice. */
function People({ rows }: { rows: Any[] }) {
  if (!rows.length) return <Empty title="No payments yet" />;
  const tot = rows.reduce((a, p) => ({ sp: a.sp + p.salary.pending, sd: a.sd + p.salary.paid, cp: a.cp + p.claims.pending, cd: a.cd + p.claims.paid }), { sp: 0, sd: 0, cp: 0, cd: 0 });
  const cell = (n: number, tone = "") => <td className={`px-4 py-2.5 text-right tabular-nums ${n ? tone : "text-slate-300"}`}>{n ? inr(n) : "–"}</td>;
  return (
    <div className="overflow-x-auto">
      <p className="px-5 pt-3 text-xs text-slate-500">Claims, reimbursements and loans are paid separately from salary and never added to a payslip, so the same amount can&apos;t be paid twice. Pending = approved, on hold or in a batch not yet settled.</p>
      <table className="mt-2 w-full text-sm">
        <thead>
          <tr className="border-y border-slate-100 bg-slate-50/60 text-xs text-slate-500">
            <th rowSpan={2} className="px-5 py-2 text-left font-medium">Employee</th>
            <th colSpan={2} className="border-l border-slate-100 px-4 pt-2 text-center font-semibold text-brand-800">Salary</th>
            <th colSpan={2} className="border-l border-slate-100 px-4 pt-2 text-center font-semibold text-plum-700">Claims, reimbursements, loans</th>
          </tr>
          <tr className="border-b border-slate-100 bg-slate-50/60 text-xs text-slate-500">
            <th className="border-l border-slate-100 px-4 pb-2 text-right font-medium">Pending</th><th className="px-4 pb-2 text-right font-medium">Paid</th>
            <th className="border-l border-slate-100 px-4 pb-2 text-right font-medium">Pending</th><th className="px-4 pb-2 text-right font-medium">Paid</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.uid} className="border-b border-slate-100 hover:bg-brand-50/40">
              <td className="px-5 py-2.5"><span className="font-medium text-slate-900">{p.who ?? "Unknown"}</span> <span className="text-xs text-slate-400">{p.eid}</span></td>
              {cell(p.salary.pending, "text-gold-700")}{cell(p.salary.paid, "text-accent-700")}{cell(p.claims.pending, "text-gold-700")}{cell(p.claims.paid, "text-accent-700")}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="bg-slate-50/60 font-semibold text-slate-900">
            <td className="px-5 py-2.5">Total</td>{cell(tot.sp)}{cell(tot.sd)}{cell(tot.cp)}{cell(tot.cd)}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function Steps({ st }: { st: string }) {
  const at = BATCH_STEPS.indexOf(st);
  return (
    <ol className="flex items-center gap-1.5 text-[11px] font-medium" aria-label={`Status: ${st}`}>
      {BATCH_STEPS.map((s, i) => (
        <li key={s} className="flex items-center gap-1.5">
          <span className={`flex h-5 items-center rounded-full px-2 ${i < at || st === "paid" ? "bg-accent-50 text-accent-700" : i === at ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-400"}`}>
            {s[0].toUpperCase() + s.slice(1)}
          </span>
          {i < BATCH_STEPS.length - 1 && <span className={`h-px w-3 ${i < at ? "bg-accent-500" : "bg-slate-200"}`} />}
        </li>
      ))}
    </ol>
  );
}

function BatchRow({ b, me, can, busy, open, setOpen, items, act }: {
  b: Any; me: string; can: Any; busy: boolean; open: boolean; setOpen: (v: boolean) => void; items: Any[]; act: (fn: () => Promise<string>) => void;
}) {
  const mine = String(b.by) === me;
  const [ref, setRef] = useState("");
  const [on, setOn] = useState("");
  const [why, setWhy] = useState("");
  const [failed, setFailed] = useState<Record<string, string>>({});
  const nFailed = Object.keys(failed).length;

  const release = () => act(async () => { await api(`/api/batches/${b._id}/release`, "POST"); return `Batch #${b.no} released. Download the bank file and upload it at the bank.`; });
  const cancel = () => act(async () => {
    const reason = window.prompt(`Cancel batch #${b.no}? Its payments go back to the queue. Reason:`) ?? "";
    if (reason.trim().length < 3) throw new Error("A reason is needed to cancel a batch.");
    await api(`/api/batches/${b._id}/cancel`, "POST", { reason });
    return `Batch #${b.no} cancelled. Its payments are back in the queue.`;
  });
  const download = () => act(async () => {
    const r = await fetch(`/api/batches/${b._id}/file`);
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Could not download the bank file");
    const url = URL.createObjectURL(await r.blob());
    Object.assign(document.createElement("a"), { href: url, download: `payment-batch-${b.no}.xlsx` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return "Bank file downloaded. It holds account numbers: keep it safe and delete it once uploaded.";
  });
  const settle = () => act(async () => {
    const j = await api<Any>(`/api/batches/${b._id}/paid`, "POST", b.ledger ? { ref, on, reason: why, failed: Object.entries(failed).map(([id, reason]) => ({ id, reason })) } : { ref, on });
    setOpen(false);
    return b.ledger ? `Batch #${b.no} settled: ${j.paid} paid${j.failed ? `, ${j.failed} failed and back in the queue` : ""}. Employees have been told.` : "Marked as paid. Employees have been notified.";
  });

  const st = b.ledger ? b.st : b.st === "paid" ? "paid" : "released";
  const live = b.st !== "paid" && b.st !== "cancelled";
  return (
    <div className="border-b border-slate-100 px-5 py-4 last:border-0">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-serif text-[15px] font-semibold text-slate-900">Batch #{b.no}
            <span className="ml-2 font-sans text-sm font-normal text-slate-500">{b.n} payment(s) · <span className="tabular-nums">{inr(b.total)}</span>{b.mode ? ` · ${b.mode}` : ""}</span>
          </p>
          <p className="mt-0.5 text-xs text-slate-500">
            Prepared by {b.bn} on {fmtDate(String(b.at).slice(0, 10))}
            {b.rbn && ` · released by ${b.rbn}`}
            {b.st === "paid" && ` · settled ${fmtDate(b.on)}, ref ${b.ref}${b.pbn ? ` by ${b.pbn}` : ""}`}
            {b.failN ? ` · ${b.failN} failed` : ""}
            {b.st === "cancelled" && b.why ? ` · cancelled: ${b.why}` : ""}
          </p>
        </div>
        {b.st === "cancelled" ? <Badge tone="slate">Cancelled</Badge> : <Steps st={st} />}
      </div>

      {live && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {b.ledger && (can.prepare || can.release) && <Btn variant="sec" disabled={busy} onClick={download}><Icon name="download" className="h-4 w-4" />Bank file</Btn>}
          {b.ledger && b.st === "prepared" && can.release && (mine
            ? <span className="text-xs text-slate-500">Someone else releases this: you prepared it.</span>
            : <Btn disabled={busy} onClick={release}>Release to bank</Btn>)}
          {b.ledger && b.st === "prepared" && can.prepare && <Btn variant="ghost" disabled={busy} onClick={cancel}>Cancel batch</Btn>}
          {(b.st === "released" || !b.ledger) && can.release && (mine
            ? <span className="text-xs text-slate-500">Someone else records the bank&apos;s result: you prepared this batch.</span>
            : !open && <Btn disabled={busy} onClick={() => setOpen(true)}>Record bank result</Btn>)}
        </div>
      )}

      {open && live && (
        <div className="mt-4 animate-rise rounded-xl border border-brand-100 bg-brand-50/40 p-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Input label="Bank reference (UTR or batch ref)" value={ref} onChange={(e) => setRef(e.target.value)} />
            <Input label="Paid on" type="date" value={on} onChange={(e) => setOn(e.target.value)} />
            {b.ledger && <Input label="How you confirmed it" placeholder="Checked the bank statement" value={why} onChange={(e) => setWhy(e.target.value)} />}
          </div>
          {b.ledger && items.length > 0 && (
            <div className="mt-4">
              <p className="mb-2 text-xs font-medium text-slate-600">Tick any line the bank rejected. It goes back to the queue with your reason.</p>
              <ul className="max-h-72 overflow-y-auto rounded-lg border border-slate-200 bg-white">
                {items.map((i) => {
                  const f = failed[i.id] !== undefined;
                  return (
                    <li key={i.id} className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-3 py-2 text-sm last:border-0">
                      <input type="checkbox" checked={f} aria-label={`Failed: ${i.who}`} onChange={() => setFailed((x) => { const n = { ...x }; if (f) delete n[i.id]; else n[i.id] = ""; return n; })} className="h-4 w-4 rounded border-slate-300 text-red-600" />
                      <span className="font-mono text-xs text-slate-400">{i.lineRef}</span>
                      <span className="flex-1">{i.who} <span className="text-slate-400">· {i.label}</span></span>
                      <span className="tabular-nums">{inr(i.amount)}</span>
                      {f && <input placeholder="Reason, e.g. account closed" value={failed[i.id]} onChange={(e) => setFailed({ ...failed, [i.id]: e.target.value })} className={`${inputCls} basis-full py-1.5`} />}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          <div className="mt-4 flex gap-2">
            <Btn disabled={busy || ref.trim().length < 3 || (b.ledger && why.trim().length < 5) || Object.values(failed).some((r) => r.trim().length < 3)} onClick={settle}>
              {nFailed ? `Save: ${items.length - nFailed} paid, ${nFailed} failed` : "Mark all paid"}
            </Btn>
            <Btn variant="ghost" onClick={() => setOpen(false)}>Close</Btn>
          </div>
        </div>
      )}
    </div>
  );
}
