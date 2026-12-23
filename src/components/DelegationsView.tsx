"use client";
import { FormEvent, useState } from "react";
import { api } from "@/lib/client";
import { Badge, Btn, Card, Check, Empty, Input, Msg, inputCls } from "./ui";
import { useApi, useSubmit, type Any } from "./hooks";
import { fmtDate } from "@/lib/fmt";
import { todayIST } from "@/lib/dates";

const TYPES = [["exp", "Expense claims"], ["leave", "Leave"], ["reimb", "Reimbursements"], ["loan", "Loans and advances"], ["att", "Attendance requests"]] as const;

/** Hand off approvals while away. Employees manage their own; role managers (HR) can set one up for anyone. */
export default function DelegationsView() {
  const { data, err, reload } = useApi<Any>("/api/delegations");
  const [today] = useState(todayIST); // read once, so rendering stays pure
  const [f, setF] = useState<Any>(() => ({ fromUid: "", toUid: "", fromDate: today, toDate: today, types: [] as string[], reason: "" }));
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const { run, busy } = useSubmit();
  if (!data) return <Msg err={err} />;

  const send = (method: string, url: string, b?: unknown, done = "Saved.") => run(async () => {
    setMsg({ err: "", ok: "" });
    try { await api(url, method, b); setMsg({ err: "", ok: done }); reload(); }
    catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });
  const submit = (e: FormEvent) => { e.preventDefault(); send("POST", "/api/delegations", f, "Hand-off saved. Your approvals go to them for those dates."); };
  const toggle = (t: string) => setF({ ...f, types: f.types.includes(t) ? f.types.filter((x: string) => x !== t) : [...f.types, t] });

  return (
    <>
      <Msg err={msg.err} ok={msg.ok} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2" flush title="Current and upcoming hand-offs" subtitle="Requests already waiting for the person who is away move to the stand-in for those dates. Nobody can approve their own request this way.">
          {data.items.length ? (
            <div className="divide-y divide-slate-100">
              {data.items.map((x: Any) => {
                const live = x.fromDate <= today && today <= x.toDate;
                const mine = x.fromUid === data.me;
                return (
                  <div key={x._id} className="flex items-start justify-between gap-3 px-5 py-3 text-sm">
                    <div>
                      <p className="font-medium text-slate-900">{x.fromName} <span className="text-slate-400">to</span> {x.toName} {live ? <Badge tone="green">Active</Badge> : <Badge tone="slate">Upcoming</Badge>}</p>
                      <p className="text-xs text-slate-500">{fmtDate(x.fromDate)} to {fmtDate(x.toDate)} · {x.types?.length ? x.types.map((t: string) => TYPES.find((y) => y[0] === t)?.[1]).join(", ") : "All requests"}{x.reason ? ` · ${x.reason}` : ""}</p>
                    </div>
                    {(mine || data.admin) && <button onClick={() => confirm("End this hand-off?") && send("DELETE", `/api/delegations/${x._id}`, undefined, "Hand-off ended.")} className="text-sm font-medium text-red-600">End</button>}
                  </div>
                );
              })}
            </div>
          ) : <Empty title="No hand-offs" text="Going on leave? Choose someone to approve for you while you are away." />}
        </Card>
        <Card title="Hand off approvals">
          <form onSubmit={submit} className="space-y-4">
            {data.admin && (
              <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Whose approvals</span>
                <select value={f.fromUid} onChange={(e) => setF({ ...f, fromUid: e.target.value })} className={inputCls}>
                  <option value="">Mine</option>
                  {data.people.filter((p: Any) => p.id !== data.me).map((p: Any) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
            )}
            <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Stand-in approver</span>
              <select required value={f.toUid} onChange={(e) => setF({ ...f, toUid: e.target.value })} className={inputCls}>
                <option value="">Choose...</option>
                {data.people.filter((p: Any) => p.id !== (f.fromUid || data.me)).map((p: Any) => <option key={p.id} value={p.id}>{p.name}{p.eid ? ` (${p.eid})` : ""}</option>)}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <Input label="From" type="date" required min={today} value={f.fromDate} onChange={(e) => setF({ ...f, fromDate: e.target.value })} />
              <Input label="To" type="date" required min={f.fromDate} value={f.toDate} onChange={(e) => setF({ ...f, toDate: e.target.value })} />
            </div>
            <div><span className="mb-1.5 block text-xs font-medium text-slate-600">Which requests (none ticked = all)</span>
              <div className="space-y-1.5">{TYPES.map(([k, l]) => <Check key={k} label={l} checked={f.types.includes(k)} onChange={() => toggle(k)} />)}</div>
            </div>
            <Input label="Reason (optional)" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="e.g. On leave" />
            <Btn disabled={busy || !f.toUid} className="w-full">Save hand-off</Btn>
          </form>
        </Card>
      </div>
    </>
  );
}
