"use client";
import { FormEvent, useEffect, useState } from "react";
import { api } from "@/lib/client";
import { Btn, Card, Input, Msg, PageHeader, btnCls, inputCls } from "@/components/ui";
import { useSubmit, type Any } from "@/components/hooks";
import { Icon } from "@/components/icons";

export default function Page() {
  const [fy, setFy] = useState("");
  const [f, setF] = useState<Record<string, string>>({ regime: "new", d80c: "", d80d: "", rent: "", hli: "", nps: "", oth: "" });
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const { run, busy } = useSubmit();

  useEffect(() => {
    api<Any>("/api/tax").then((j) => {
      setFy(j.fy);
      if (j.decl) setF(Object.fromEntries(["regime", "d80c", "d80d", "rent", "hli", "nps", "oth"].map((k) => [k, j.decl[k] != null ? String(j.decl[k]) : ""])));
    }).catch((e) => setMsg({ err: e.message, ok: "" }));
  }, []);

  const save = (e: FormEvent) => { e.preventDefault(); return run(async () => { try { await api("/api/tax", "PUT", f); setMsg({ err: "", ok: "Declaration saved for the rest of the year." }); } catch (x) { setMsg({ err: (x as Error).message, ok: "" }); } }); };
  const n = (k: string, label: string, hint?: string) => <Input label={label} type="number" min={0} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} hint={hint} />;

  return (
    <>
      <PageHeader title="Tax declaration" subtitle={`Financial year ${fy}. Tell payroll how to plan your tax.`}
        actions={<a href={`/api/tax/statement?fy=${fy}`} className={btnCls("sec")}><Icon name="download" className="h-4 w-4" />Annual tax statement (PDF)</a>} />
      <Msg err={msg.err} ok={msg.ok} />
      <form onSubmit={save} className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2" title="Your declaration">
          <label className="mb-4 block max-w-xs"><span className="mb-1.5 block text-xs font-medium text-slate-600">Tax regime</span>
            <select value={f.regime} onChange={(e) => setF({ ...f, regime: e.target.value })} className={inputCls}><option value="new">New regime (default)</option><option value="old">Old regime (with deductions)</option></select></label>
          {f.regime === "old" ? (
            <div className="grid gap-4 sm:grid-cols-2">
              {n("d80c", "Savings and insurance (80C type), other than PF", "Your own PF is added automatically. Limit Rs 1,50,000")}
              {n("d80d", "Health insurance premium", "Limit applies")}
              {n("rent", "Rent paid in the year", "Used for the HRA exemption")}
              {n("hli", "Home loan interest", "Limit Rs 2,00,000")}
              {n("nps", "NPS (additional)", "Limit Rs 50,000")}
              {n("oth", "Other deductions")}
            </div>
          ) : <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">The new regime has no investment deductions for salaried employees apart from the standard deduction, so nothing else is needed.</p>}
          <div className="mt-5"><Btn disabled={busy}>{busy ? "Saving..." : "Save declaration"}</Btn></div>
        </Card>
        <Card title="Good to know">
          <ul className="space-y-3 text-sm text-slate-600">
            <li>Payroll uses this to estimate monthly TDS, if your company has turned automatic TDS on.</li>
            <li>The annual statement is a summary built from your payslips, not the official TDS certificate. For 2026-27 onwards the official one is Form 130 (earlier years Form 16), issued from TRACES after the company files its TDS return.</li>
            <li>Check the figures with your tax advisor before filing your return.</li>
          </ul>
        </Card>
      </form>
    </>
  );
}
