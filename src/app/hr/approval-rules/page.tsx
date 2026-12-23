"use client";
import { FormEvent, useState } from "react";
import { api } from "@/lib/client";
import { Badge, Btn, Card, Check, Empty, Input, Msg, PageHeader, inputCls } from "@/components/ui";
import { useApi, useSubmit, type Any } from "@/components/hooks";
import DelegationsView from "@/components/DelegationsView";
import { inr } from "@/lib/fmt";

const TABS = ["Approval rules", "Hand-offs"] as const;
const TYPE: Record<string, string> = { exp: "Expense claim", leave: "Leave", reimb: "Reimbursement", loan: "Loan / advance", att: "Attendance request" };
const P0 = { name: "", type: "reimb", minAmount: 0, maxAmount: "", branchId: "", deptId: "", steps: [] as string[], active: true };

export default function Page() {
  const [tab, setTab] = useState<(typeof TABS)[number]>(TABS[0]);
  return (
    <>
      <PageHeader title="Approval rules and hand-offs" subtitle="Who approves each request, by type and amount, and who stands in when an approver is away." />
      <div className="mb-4 flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
        {TABS.map((t) => <button key={t} onClick={() => setTab(t)} className={`rounded-md px-3 py-1.5 text-sm font-medium ${tab === t ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>{t}</button>)}
      </div>
      {tab === "Approval rules" ? <Rules /> : <DelegationsView />}
    </>
  );
}

function Rules() {
  const { data, err, reload } = useApi<Any>("/api/approval-policies");
  const { data: org } = useApi<Any>("/api/org");
  const [f, setF] = useState<Any>(P0);
  const [id, setId] = useState("");
  const [add, setAdd] = useState("");
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const { run, busy } = useSubmit();
  if (!data) return <Msg err={err} />;

  const label = (k: string) => data.steps.find((s: Any) => s.key === k)?.label ?? "Removed role";
  const unit = (list: Any[] | undefined, v?: string | null) => list?.find((x: Any) => x._id === v)?.name;
  const reset = () => { setF(P0); setId(""); setAdd(""); };
  const send = (method: string, url: string, b: unknown, done: string) => run(async () => {
    setMsg({ err: "", ok: "" });
    try { await api(url, method, b); setMsg({ err: "", ok: done }); reset(); reload(); }
    catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });
  const submit = (e: FormEvent) => { e.preventDefault(); send(id ? "PUT" : "POST", id ? `/api/approval-policies/${id}` : "/api/approval-policies", f, id ? "Rule saved. New requests use it; requests already raised keep their approvers." : "Rule added."); };
  const move = (i: number, d: number) => { const s = [...f.steps]; [s[i], s[i + d]] = [s[i + d], s[i]]; setF({ ...f, steps: s }); };
  const unitText = (p: Any) => [unit(org?.branches, p.branchId), unit(org?.departments, p.deptId)].filter(Boolean).join(" / ") || "Whole company";
  const band = (p: Any) => (["leave", "att"].includes(p.type) ? `${p.minAmount}${p.maxAmount != null ? ` to ${p.maxAmount}` : "+"} day(s)` : `${inr(p.minAmount)}${p.maxAmount != null ? ` to ${inr(p.maxAmount)}` : " and above"}`);

  return (
    <>
      <Msg err={msg.err} ok={msg.ok} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card flush title={`Rules (${data.items.length})`} subtitle="The most specific rule wins: a department rule beats a branch rule beats a company rule. Approvers are fixed when the request is raised.">
            {data.items.length ? (
              <div className="divide-y divide-slate-100">
                {data.items.map((p: Any) => (
                  <div key={p._id} className="flex items-start justify-between gap-3 px-5 py-3 text-sm">
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900">{p.name || `${TYPE[p.type]} rule`} <Badge tone="blue">{TYPE[p.type]}</Badge> {!p.active && <Badge tone="slate">Off</Badge>}</p>
                      <p className="text-xs text-slate-500">{band(p)} · {unitText(p)}</p>
                      <p className="mt-1 text-xs text-slate-700">{p.steps.map(label).join("  →  ")}</p>
                    </div>
                    <button onClick={() => { setId(p._id); setF({ ...P0, ...p, maxAmount: p.maxAmount ?? "", branchId: p.branchId ?? "", deptId: p.deptId ?? "" }); }} className="text-sm font-medium text-brand-700">Edit</button>
                  </div>
                ))}
              </div>
            ) : <Empty title="No rules yet" text="Until you add one, the built-in chains below apply." />}
          </Card>
          <Card title="Built-in chains" subtitle="Used for any request no rule matches.">
            <ul className="space-y-1 text-sm text-slate-700">
              {Object.entries(data.defaults).map(([t, s]) => <li key={t}><b>{TYPE[t]}:</b> {(s as string[]).map(label).join(" → ")}, then HR if nobody else can approve</li>)}
            </ul>
            <p className="mt-3 text-xs text-slate-500">A step with nobody in the post moves up a level (team lead → department manager → branch manager → main branch manager). Requesters never approve their own request: a manager&apos;s claim starts one level above them.</p>
          </Card>
        </div>
        <Card title={id ? "Edit rule" : "Add a rule"}>
          <form onSubmit={submit} className="space-y-4">
            <Input label="Name (optional)" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Large expenses" />
            <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Request type</span>
              <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} className={inputCls}>
                {Object.entries(TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <Input label={["leave", "att"].includes(f.type) ? "From (days)" : "From (₹)"} type="number" min={0} step="0.01" value={f.minAmount} onChange={(e) => setF({ ...f, minAmount: e.target.value })} />
              <Input label={["leave", "att"].includes(f.type) ? "Up to (days)" : "Up to (₹)"} type="number" min={0} step="0.01" value={f.maxAmount} onChange={(e) => setF({ ...f, maxAmount: e.target.value })} hint="Empty = no limit" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Branch</span>
                <select value={f.branchId} onChange={(e) => setF({ ...f, branchId: e.target.value })} className={inputCls}>
                  <option value="">Any</option>{org?.branches?.map((b: Any) => <option key={b._id} value={b._id}>{b.name}</option>)}
                </select>
              </label>
              <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Department</span>
                <select value={f.deptId} onChange={(e) => setF({ ...f, deptId: e.target.value })} className={inputCls}>
                  <option value="">Any</option>{org?.departments?.map((d: Any) => <option key={d._id} value={d._id}>{d.name}</option>)}
                </select>
              </label>
            </div>
            <div>
              <span className="mb-1.5 block text-xs font-medium text-slate-600">Approval steps, in order</span>
              <ol className="space-y-1.5">
                {f.steps.map((s: string, i: number) => (
                  <li key={i} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-1.5 text-sm">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand-600 text-[11px] font-semibold text-white">{i + 1}</span>
                    <span className="flex-1">{label(s)}</span>
                    <button type="button" disabled={i === 0} onClick={() => move(i, -1)} className="px-1 text-slate-400 hover:text-slate-700 disabled:opacity-30" aria-label="Move up">↑</button>
                    <button type="button" disabled={i === f.steps.length - 1} onClick={() => move(i, 1)} className="px-1 text-slate-400 hover:text-slate-700 disabled:opacity-30" aria-label="Move down">↓</button>
                    <button type="button" onClick={() => setF({ ...f, steps: f.steps.filter((_: string, j: number) => j !== i) })} className="px-1 text-red-500" aria-label="Remove">×</button>
                  </li>
                ))}
              </ol>
              <div className="mt-2 flex gap-2">
                <select value={add} onChange={(e) => setAdd(e.target.value)} className={inputCls}>
                  <option value="">Add a step...</option>
                  {data.steps.map((s: Any) => <option key={s.key} value={s.key}>{s.label}</option>)}
                </select>
                <Btn type="button" variant="sec" disabled={!add || f.steps.length >= 6} onClick={() => { setF({ ...f, steps: [...f.steps, add] }); setAdd(""); }}>Add</Btn>
              </div>
            </div>
            <Check label="Rule is on" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />
            <div className="flex gap-2">
              <Btn disabled={busy || !f.steps.length} className="flex-1">{id ? "Save rule" : "Add rule"}</Btn>
              {id && <Btn type="button" variant="sec" onClick={reset}>Cancel</Btn>}
            </div>
            {id && <button type="button" onClick={() => confirm("Delete this rule? Requests already raised keep their approvers.") && send("DELETE", `/api/approval-policies/${id}`, undefined, "Rule deleted.")} className="text-xs font-medium text-red-600">Delete rule</button>}
          </form>
        </Card>
      </div>
    </>
  );
}
