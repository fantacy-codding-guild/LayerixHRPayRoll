"use client";
import { FormEvent, useState } from "react";
import { api } from "@/lib/client";
import { Badge, Btn, Card, Check, Input, Msg, PageHeader, inputCls } from "@/components/ui";
import { useApi, useSubmit, type Any } from "@/components/hooks";
import SpendView from "@/components/SpendView";
import { inr } from "@/lib/fmt";

const TABS = ["Team spend", "Categories and rates"] as const;
const KIND: Record<string, string> = { actual: "Bill amount", per_km: "Per km", per_day: "Per day" };
const C0 = { name: "", kind: "actual", rate: "", rateFoodProvided: "", rateFoodNotProvided: "", dailyLimit: "", monthlyLimit: "", receiptAbove: "", receiptHard: false, needsReason: false, needsRoute: false, taxTreatment: "reimbursement", active: true };

export default function Page() {
  const [tab, setTab] = useState<(typeof TABS)[number]>(TABS[0]);
  return (
    <>
      <PageHeader title="Expenses" subtitle="What people spend, and the categories, rates and limits they claim against." />
      <div className="mb-4 flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
        {TABS.map((t) => <button key={t} onClick={() => setTab(t)} className={`rounded-md px-3 py-1.5 text-sm font-medium ${tab === t ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>{t}</button>)}
      </div>
      {tab === "Team spend" ? <SpendView /> : <Categories />}
    </>
  );
}

function Categories() {
  const { data, err, reload } = useApi<Any>("/api/expenses/categories");
  const [f, setF] = useState<Any>(C0);
  const [id, setId] = useState("");
  const [builtIn, setBuiltIn] = useState(false);
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const { run, busy } = useSubmit();
  if (!data) return <Msg err={err} />;
  const v = (x: unknown) => (x == null ? "" : x);
  const reset = () => { setF(C0); setId(""); setBuiltIn(false); };
  const submit = (e: FormEvent) => { e.preventDefault(); run(async () => {
    setMsg({ err: "", ok: "" });
    try { await api(id ? `/api/expenses/categories/${id}` : "/api/expenses/categories", id ? "PUT" : "POST", f); setMsg({ err: "", ok: "Saved. New lines use these rates; lines already saved keep theirs." }); reset(); reload(); }
    catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  }); };
  const rateText = (c: Any) => c.kind === "per_km" ? `${inr(c.rate)}/km` : c.kind === "per_day" ? `${inr(c.rateFoodProvided)} / ${inr(c.rateFoodNotProvided)} per day` : "Bill amount";
  return (
    <>
      <Msg err={msg.err} ok={msg.ok} />
      <div className="mb-4 rounded-lg border border-gold-300 bg-gold-50 px-4 py-3 text-sm text-gold-700">Tax treatment (reimbursement or taxable allowance) decides how a line is handled in payroll. Have your CA confirm it for each category, especially daily allowance and per-km rates.</div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2" flush title={`Categories (${data.items.length})`}>
          <div className="divide-y divide-slate-100">
            {data.items.map((c: Any) => (
              <div key={c._id} className="flex items-start justify-between gap-3 px-5 py-3 text-sm">
                <div>
                  <p className="font-medium text-slate-900">{c.name} {!c.active && <Badge tone="slate">Off</Badge>} <Badge tone={c.taxTreatment === "taxable_allowance" ? "plum" : "blue"}>{c.taxTreatment === "taxable_allowance" ? "Taxable allowance" : "Reimbursement"}</Badge></p>
                  <p className="text-xs text-slate-500">{rateText(c)}{c.dailyLimit != null ? ` · ${inr(c.dailyLimit)}/day limit` : ""}{c.monthlyLimit != null ? ` · ${inr(c.monthlyLimit)}/month limit` : ""} · {c.receiptAbove == null ? "no bill needed" : c.receiptAbove === 0 ? "bill always" : `bill above ${inr(c.receiptAbove)}`}{c.receiptHard ? " (required)" : ""}</p>
                </div>
                <button onClick={() => { setId(c._id); setBuiltIn(!!c.key); setF({ ...C0, ...Object.fromEntries(Object.entries(c).map(([k, x]) => [k, v(x)])) }); }} className="text-sm font-medium text-brand-700">Edit</button>
              </div>
            ))}
          </div>
        </Card>
        <Card title={id ? "Edit category" : "Add a category"}>
          <form onSubmit={submit} className="space-y-3">
            <Input label="Name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
            <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Amount is</span>
              <select disabled={builtIn} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} className={inputCls}>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            </label>
            {f.kind === "per_km" && <Input label="Rate per km (₹)" type="number" min={0} step="0.01" required value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} />}
            {f.kind === "per_day" && <div className="grid grid-cols-2 gap-3"><Input label="Food provided (₹)" type="number" min={0} required value={f.rateFoodProvided} onChange={(e) => setF({ ...f, rateFoodProvided: e.target.value })} /><Input label="Food not provided (₹)" type="number" min={0} required value={f.rateFoodNotProvided} onChange={(e) => setF({ ...f, rateFoodNotProvided: e.target.value })} /></div>}
            <div className="grid grid-cols-2 gap-3"><Input label="Daily limit (₹)" type="number" min={0} value={f.dailyLimit} onChange={(e) => setF({ ...f, dailyLimit: e.target.value })} hint="Empty = none" /><Input label="Monthly limit (₹)" type="number" min={0} value={f.monthlyLimit} onChange={(e) => setF({ ...f, monthlyLimit: e.target.value })} /></div>
            <Input label="Bill needed above (₹)" type="number" min={0} value={f.receiptAbove} onChange={(e) => setF({ ...f, receiptAbove: e.target.value })} hint="0 = always, empty = never" />
            <Check label="Can't submit without the bill" checked={f.receiptHard} onChange={(e) => setF({ ...f, receiptHard: e.target.checked })} />
            <Check label="Reason required (10+ characters)" checked={f.needsReason} onChange={(e) => setF({ ...f, needsReason: e.target.checked })} />
            <Check label="From / to places required" checked={f.needsRoute} onChange={(e) => setF({ ...f, needsRoute: e.target.checked })} />
            <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Tax treatment</span>
              <select value={f.taxTreatment} onChange={(e) => setF({ ...f, taxTreatment: e.target.value })} className={inputCls}><option value="reimbursement">Reimbursement against bills</option><option value="taxable_allowance">Taxable allowance</option></select>
            </label>
            {id && <Check label="Category is on" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />}
            <div className="flex gap-2"><Btn disabled={busy} className="flex-1">{id ? "Save" : "Add category"}</Btn>{id && <Btn type="button" variant="sec" onClick={reset}>Cancel</Btn>}</div>
          </form>
        </Card>
      </div>
    </>
  );
}
