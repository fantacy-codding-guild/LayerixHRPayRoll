"use client";
import { useState } from "react";
import { api } from "@/lib/client";
import { Avatar, Badge, Btn, Card, Empty, Msg, PageHeader, inputCls } from "./ui";
import { useApi, useSubmit, type Any } from "./hooks";
import { Steps, StatusBadge, Thread, describe } from "./RequestPage";
import ExpenseReview from "./ExpenseReview";

const LABEL: Record<string, string> = { exp: "Expense claim", leave: "Leave", reimb: "Reimbursement", loan: "Loan / advance", att: "Attendance", help: "Help desk" };
const age = (d: string) => { const n = Math.floor((Date.now() - new Date(d).getTime()) / 86400e3); return n <= 0 ? "today" : `${n} day${n > 1 ? "s" : ""} ago`; };

/** `only`: one type of request, shown inside another page (no title or tabs). `onDecided`: tell that page to reload. */
export default function ApprovalsInbox({ hr, only, onDecided }: { hr: boolean; only?: string; onDecided?: () => void }) {
  const [ty, setTy] = useState(only ?? "");
  const { data, err, reload } = useApi<Any>(`/api/approvals${ty ? `?ty=${ty}` : ""}`, []);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const [open, setOpen] = useState<string | null>(null);
  const { run, busy } = useSubmit();

  const items: Any[] = data?.items ?? [];
  const tabs = hr ? ["", "att", "leave", "exp", "reimb", "loan", "help"] : ["", "att", "leave", "exp", "reimb", "loan"];
  const toggle = (id: string) => { const n = new Set(sel); n.has(id) ? n.delete(id) : n.add(id); setSel(n); };
  const actionable = items.filter((i) => i.canAct && i.ty !== "help");

  const decide = (ids: string[], decision: "approved" | "rejected") => run(async () => {
    setMsg({ err: "", ok: "" });
    try {
      const j = await api<{ results: { ok: boolean; error?: string }[] }>("/api/approvals", "POST", { ids, decision, note });
      const bad = j.results.filter((r) => !r.ok);
      setMsg({ err: bad.length ? `${bad.length} could not be processed: ${bad[0].error}` : "", ok: `${j.results.length - bad.length} request(s) ${decision}.` });
      setSel(new Set()); setNote(""); reload(); onDecided?.();
    } catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });

  return (
    <>
      {!only && <PageHeader title={hr ? "Approvals and help desk" : "Approvals"} subtitle={hr ? "Everything waiting for HR, plus requests your managers have not answered yet." : "Requests from your team that need your decision."} />}
      <Msg err={err || msg.err} ok={msg.ok} />
      <Card flush title={only ? "Waiting for a decision" : undefined}>
        <div className={only && !actionable.length ? "hidden" : "flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3"}>
          <div className={only ? "hidden" : "flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1"}>
            {tabs.map((t) => (
              <button key={t} onClick={() => { setTy(t); setSel(new Set()); }} className={`rounded-md px-3 py-1.5 text-sm font-medium ${ty === t ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>{t ? LABEL[t] : "All"}</button>
            ))}
          </div>
          {actionable.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (required to reject)" className={inputCls + " !w-56"} />
              <Btn disabled={busy || !sel.size} onClick={() => decide([...sel], "approved")}>Approve ({sel.size})</Btn>
              <Btn variant="danger" disabled={busy || !sel.size} onClick={() => decide([...sel], "rejected")}>Reject</Btn>
            </div>
          )}
        </div>
        {actionable.length > 1 && (
          <div className="border-b border-slate-100 px-5 py-2 text-xs text-slate-500">
            <button className="font-medium text-brand-600" onClick={() => setSel(new Set(actionable.map((i) => i._id)))}>Select all {actionable.length}</button>
            {sel.size > 0 && <button className="ml-3 font-medium text-slate-500" onClick={() => setSel(new Set())}>Clear</button>}
          </div>
        )}
        {items.map((r) => {
          const d = describe(r);
          return (
            <div key={r._id} className="flex gap-3 border-b border-slate-100 px-5 py-4 last:border-0">
              <div className="pt-1">{r.canAct && r.ty !== "help" ? <input type="checkbox" checked={sel.has(r._id)} onChange={() => toggle(r._id)} className="h-4 w-4 rounded border-slate-300 text-brand-600" /> : <span className="block w-4" />}</div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Avatar name={r.who.name} /><span className="text-sm font-medium text-slate-900">{r.who.name}</span>
                  <span className="text-xs text-slate-400">{r.who.eid} {r.who.dept && `| ${r.who.dept}`}</span>
                  <Badge tone="blue">{LABEL[r.ty]}</Badge><StatusBadge r={r} />
                  <span className="text-xs text-slate-400">{age(r.createdAt)}</span>
                </div>
                <p className="mt-2 text-sm font-medium text-slate-800">{d.title}</p>
                {d.lines.map((l, i) => <p key={i} className="text-xs text-slate-500">{l}</p>)}
                <Steps r={r} />
                {r.ty === "exp" && <ExpenseReview r={r} canAct={r.canAct} onDone={reload} onMsg={setMsg} />}
                {r.ty === "help" && (open === r._id ? <Thread r={r} onSent={reload} /> : <button className="mt-2 text-xs font-medium text-brand-600" onClick={() => setOpen(r._id)}>Open conversation</button>)}
                {r.canAct && r.delegated && <p className="mt-1 text-xs text-sapphire-700">You are approving on someone&apos;s behalf (hand-off)</p>}
                {!r.canAct && r.ty !== "help" && (() => { const s = r.steps.find((x: Any) => x.st === "pending"); return <p className="mt-1 text-xs text-amber-700">Waiting for {s?.un ?? (s?.r === "mgr" ? "the manager" : s?.r === "finance" ? "Finance" : "HR")}</p>; })()}
              </div>
              {r.canAct && r.ty !== "exp" && (
                <div className="flex shrink-0 flex-col gap-2">
                  {r.ty === "help" ? <Btn variant="sec" className="!py-1.5" disabled={busy} onClick={() => decide([r._id], "approved")}>Mark resolved</Btn> : (
                    <>
                      <Btn className="!py-1.5" disabled={busy} onClick={() => decide([r._id], "approved")}>Approve</Btn>
                      <Btn variant="sec" className="!py-1.5" disabled={busy} onClick={() => decide([r._id], "rejected")}>Reject</Btn>
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {data && !items.length && <Empty title="Nothing waiting" text="New requests will show up here and in the menu badge." />}
      </Card>
    </>
  );
}
