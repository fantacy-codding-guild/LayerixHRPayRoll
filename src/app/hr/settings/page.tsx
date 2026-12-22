"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { Badge, Btn, Card, Check, Input, Msg, PageHeader, btnCls, inputCls } from "@/components/ui";
import { useSubmit, type Any } from "@/components/hooks";
import ListEditor from "@/components/ListEditor";
import { Icon } from "@/components/icons";
import { fmtDate } from "@/lib/fmt";
import { PT_STATES } from "@/lib/ptrules";

const TABS = ["Organisation", "Pay components", "Email", "Payroll options", "Backup"];

export default function Page() {
  const [tab, setTab] = useState(TABS[0]);
  const [now] = useState(() => Date.now()); // read once: rendering must not depend on the clock
  const [s, setS] = useState<Any>(null);
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const { run, busy } = useSubmit();
  const [c, setC] = useState({ k: "", n: "", t: "e" });

  useEffect(() => { api("/api/settings").then(setS).catch((e) => setMsg({ err: e.message, ok: "" })); }, []);
  if (!s) return <Msg err={msg.err} />;

  const save = (keys: string[], label: string) => run(async () => {
    setMsg({ err: "", ok: "" });
    try { const b: Any = {}; for (const k of keys) b[k] = s[k]; await api("/api/settings", "PUT", JSON.parse(JSON.stringify(b))); setMsg({ err: "", ok: `${label} saved.` }); }
    catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });
  const mail = s.mail ?? {};
  const setMail = (k: string, v: unknown) => setS({ ...s, mail: { ...mail, [k]: v } });
  const comps: Any[] = s.components ?? [];
  const days = s.lastBackup ? Math.floor((now - new Date(s.lastBackup).getTime()) / 86400e3) : null;

  return (
    <>
      <PageHeader title="Settings" subtitle="Organisation, pay components, email and data safety." />
      <div className="mb-4 flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
        {TABS.map((t) => <button key={t} onClick={() => { setTab(t); setMsg({ err: "", ok: "" }); }} className={`rounded-md px-3 py-1.5 text-sm font-medium ${tab === t ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>{t}</button>)}
      </div>
      <Msg err={msg.err} ok={msg.ok} />

      {tab === "Organisation" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <p className="rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-800 lg:col-span-2">
            Branch heads, the main branch, teams and roles are now managed on <a href="/hr/org" className="font-semibold underline">Organisation and roles</a>.
            {s.orgV2 ? " These lists are kept in step with it automatically and can't be edited here." : " The lists below are the old name lists, used until your data is migrated."}
          </p>
          {!s.orgV2 && <>
          <Card title="Branches" subtitle="Used for holidays, manager access and reports"><ListEditor items={s.branches ?? []} onChange={(v) => setS({ ...s, branches: v })} placeholder="e.g. Bengaluru HQ" /></Card>
          <Card title="Departments"><ListEditor items={s.departments ?? []} onChange={(v) => setS({ ...s, departments: v })} placeholder="e.g. Engineering" /></Card>
          <div><Btn disabled={busy} onClick={() => save(["branches", "departments"], "Organisation")}>Save organisation</Btn></div>
          </>}
        </div>
      )}

      {tab === "Pay components" && (
        <Card title="Custom pay components" subtitle="Extra earnings or deductions such as bonus, incentive, arrears or recoveries. Set each person's monthly amount on their profile, or type a one-off amount on the payslip.">
          <div className="divide-y divide-slate-100">
            {comps.map((x, i) => (
              <div key={x.k} className="flex items-center justify-between py-2.5 text-sm">
                <span><b className="text-slate-900">{x.n}</b> <span className="text-xs text-slate-400">({x.k})</span></span>
                <span className="flex items-center gap-4"><Badge tone={x.t === "d" ? "red" : "green"}>{x.t === "d" ? "Deduction" : "Earning"}</Badge>
                  <button type="button" onClick={() => setS({ ...s, components: comps.filter((_, j) => j !== i) })} className="text-xs font-medium text-red-600">Remove</button></span>
              </div>
            ))}
            {!comps.length && <p className="py-3 text-sm text-slate-400">No custom components yet.</p>}
          </div>
          <div className="mt-4 grid items-end gap-3 sm:grid-cols-12">
            <div className="sm:col-span-3"><Input label="Key" value={c.k} onChange={(e) => setC({ ...c, k: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "") })} hint="lowercase, e.g. bonus" /></div>
            <div className="sm:col-span-4"><Input label="Name on payslip" value={c.n} onChange={(e) => setC({ ...c, n: e.target.value })} /></div>
            <label className="block sm:col-span-3"><span className="mb-1.5 block text-xs font-medium text-slate-600">Type</span><select value={c.t} onChange={(e) => setC({ ...c, t: e.target.value })} className={inputCls}><option value="e">Earning</option><option value="d">Deduction</option></select></label>
            <div className="sm:col-span-2"><Btn type="button" className="w-full" disabled={!c.k || !c.n} onClick={() => { setS({ ...s, components: [...comps, c] }); setC({ k: "", n: "", t: "e" }); }}>Add</Btn></div>
          </div>
          <div className="mt-5"><Btn disabled={busy} onClick={() => save(["components"], "Pay components")}>Save components</Btn></div>
        </Card>
      )}

      {tab === "Email" && (
        <Card title="Email" subtitle="Sent through Resend. The free Resend plan allows about 100 emails a day, so a payslip-published email to a large team may not fit.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Sender name" value={mail.fromName ?? ""} onChange={(e) => setMail("fromName", e.target.value)} hint="Shown as the sender, e.g. Layerix Payroll" />
            <Input label="Finance email(s)" value={mail.financeEmail ?? ""} onChange={(e) => setMail("financeEmail", e.target.value)} hint="Payment batches are emailed here. Separate several with commas." />
            <Input label="Copy (CC) on payment batches" value={mail.cc ?? ""} onChange={(e) => setMail("cc", e.target.value)} />
            <Input label="HR can step in on manager approvals after (days)" type="number" value={mail.escalateDays ?? 3} onChange={(e) => setMail("escalateDays", e.target.value)} />
          </div>
          <div className="mt-5 flex flex-wrap gap-6">
            <Check label="Send an invite email when an employee is added" checked={mail.invite !== false} onChange={(e) => setMail("invite", e.target.checked)} />
            <Check label="Email employees when payslips are published" checked={mail.published !== false} onChange={(e) => setMail("published", e.target.checked)} />
            <Check label="Email approvers and requesters about requests" checked={mail.approvals !== false} onChange={(e) => setMail("approvals", e.target.checked)} />
          </div>
          <div className="mt-5"><Btn disabled={busy} onClick={() => save(["mail"], "Email settings")}>Save email settings</Btn></div>
        </Card>
      )}

      {tab === "Payroll options" && (
        <Card title="Payroll options">
          <div className="space-y-5">
            <div><Check label="Fill absent days and leave from attendance when generating payslips" checked={s.autoSync !== false} onChange={(e) => setS({ ...s, autoSync: e.target.checked })} />
              <p className="mt-1 pl-6 text-xs text-slate-500">Unmarked working days count as loss of pay. Turn this off if you prefer to enter or import absent days yourself.</p></div>
            <div><Check label="Suggest TDS on salary automatically" checked={!!s.tdsAuto} onChange={(e) => setS({ ...s, tdsAuto: e.target.checked })} />
              <p className="mt-1 pl-6 text-xs text-slate-500">Estimates monthly TDS from the employee&apos;s declaration using the 2026-27 slabs (surcharge is not handled). It is a suggestion: have your CA confirm it before relying on it. HR can still overwrite the TDS on any payslip.</p></div>
            <div><Check label="Work out professional tax from each branch's state" checked={!!s.ptAuto} onChange={(e) => setS({ ...s, ptAuto: e.target.checked })} />
              <p className="mt-1 pl-6 text-xs text-slate-500">PT is a fixed amount from the state&apos;s slab table (never a percentage), at most Rs 2,500 a year. It follows the employee&apos;s branch state; Maharashtra uses the employee&apos;s gender. Half-yearly and annual states are collected in equal monthly parts and settled in the period&apos;s last month. A PT you type in or import on a payslip is kept as it is. Have your CA confirm the slabs.</p>
              {s.ptAuto && (
                <details className="mt-2 pl-6 text-xs text-slate-600">
                  <summary className="cursor-pointer font-medium text-brand-700">Which states are loaded</summary>
                  <ul className="mt-2 grid gap-1 sm:grid-cols-2">
                    {PT_STATES.map((st) => (
                      <li key={st.code}><span className="font-medium text-slate-800">{st.name}</span>{" "}
                        {st.none ? <span className="text-slate-400">no PT</span> : st.missing ? <Badge tone="amber">enter by hand</Badge> : <span className="text-slate-500">{st.rules.map((r) => r.cycle === "month" ? "monthly" : r.cycle === "half" ? "half-yearly" : "yearly")[0]} slabs{st.rules.some((r) => r.verify) ? " (check with CA)" : ""}</span>}</li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
            <div><Check label="Work out Labour Welfare Fund from each branch's state" checked={!!s.lwfAuto} onChange={(e) => setS({ ...s, lwfAuto: e.target.checked })} />
              <p className="mt-1 pl-6 text-xs text-slate-500">Deducted only in the state&apos;s LWF months (June and December, December, or monthly); the employer share is added to CTC. <b>These rates are not from your own guide:</b> confirm them with your CA before switching this on. Delhi&apos;s paise amounts are entered by hand.</p></div>
            <div><Check label="Finance confirms payroll before it is published" checked={!!s.finFlow} onChange={(e) => setS({ ...s, finFlow: e.target.checked })} />
              <p className="mt-1 pl-6 text-xs text-slate-500">HR (or each branch&apos;s HR) presses Submit to Finance on the payroll page. Finance checks the totals and confirms, which publishes the payslips and queues the salaries, or returns it with a reason. HR can no longer publish directly.</p></div>
            <div><Check label="Use EPFO charges: admin 0.50% and EDLI 0.50% of PF wages" checked={!!s.epfo} onChange={(e) => setS({ ...s, epfo: e.target.checked })} />
              <p className="mt-1 pl-6 text-xs text-slate-500">Off: admin charges stay at the % of basic set under Company details (as before). On: EPF admin and EDLI are worked out separately, as EPFO bills them. Payslips already made don&apos;t change.</p></div>
            <div className="grid max-w-md grid-cols-2 gap-3">
              <Input label="Statutory bonus %" type="number" min={8.33} max={20} step="0.01" value={s.bonusPct ?? 8.33} onChange={(e) => setS({ ...s, bonusPct: e.target.value })} hint="8.33% to 20%" />
              <Input label="Minimum wage for bonus (monthly)" type="number" min={0} value={s.minWage ?? 0} onChange={(e) => setS({ ...s, minWage: e.target.value })} hint="If above Rs 7,000, bonus is worked on this" />
            </div>
          </div>
          <div className="mt-5"><Btn disabled={busy} onClick={() => save(["autoSync", "tdsAuto", "ptAuto", "lwfAuto", "epfo", "finFlow", "bonusPct", "minWage"], "Payroll options")}>Save</Btn></div>
        </Card>
      )}

      {tab === "Backup" && (
        <Card title="Backup" subtitle="The free MongoDB plan does not back your data up. Download this every month and keep it somewhere safe.">
          <div className="flex flex-wrap items-center gap-4">
            <a href="/api/backup" className={btnCls("pri")}><Icon name="download" className="h-4 w-4" />Download backup (Excel)</a>
            <a href="/api/backup?full=1" className={btnCls("sec")}>With full PAN and bank numbers</a>
            {days === null ? <Badge tone="red">Never backed up</Badge> : <Badge tone={days > 30 ? "amber" : "green"}>Last backup {fmtDate(String(s.lastBackup).slice(0, 10))}</Badge>}
          </div>
          <p className="mt-4 text-xs text-slate-500">The file holds employees, payslips, requests, 12 months of attendance and the audit log. PAN and bank account numbers show only their last 4 characters. The full version needs the full-backup permission and a sign-in with two-step login, and is recorded in the audit log. Treat either file as confidential.</p>
        </Card>
      )}
    </>
  );
}
