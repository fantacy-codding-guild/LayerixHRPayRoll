"use client";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/client";
import { Avatar, Badge, Card, Empty, Msg, PageHeader, Stat, inputCls } from "@/components/ui";
import { Progress, StackBar, TrendChart } from "@/components/charts";
import { NextPayoutBanner } from "@/components/PayoutsView";
import StorageCard from "@/components/StorageCard";
import { inr, monthName, short, shortMonth } from "@/lib/fmt";

type Mo = { _id: string; gross: number; net: number; ctc: number; pfE: number; pfR: number; esiE: number; esiR: number; ptax: number; adv: number; adm: number; n: number; pub: number; paid: number; pfDone: number };
type BandKey = "high" | "medium" | "low";
type Data = {
  company: { name: string; bandLow: number; bandHigh: number };
  headcount: { active: number; left: number; invited: number; withSalary: number };
  lastBackup?: string | null;
  acc: { hr: boolean; hrAll: boolean; md: boolean; fin: boolean };
  seePay: boolean; seeTotals: boolean;
  today: { present: number; pending: number };
  branches: { id: string; name: string; isMain: boolean; people: number; present: number; pending: number; commitment: number | null }[];
  commitment: number;
  bands: Record<BandKey, { count: number; amount: number }>;
  top: { id: string; name: string; eid?: string; desig?: string; dept?: string; gross: number; band: BandKey }[];
  depts: { name: string; count: number; amount: number }[];
  months: Mo[];
};

const tone = { high: "blue", medium: "amber", low: "slate" } as const;
const label = { high: "High", medium: "Medium", low: "Low" } as const;
const dot = { high: "bg-brand-600", medium: "bg-amber-500", low: "bg-slate-400" } as const;

export default function Dashboard() {
  const [now] = useState(() => Date.now()); // read once: rendering must not depend on the clock
  const [d, setD] = useState<Data | null>(null);
  const [m, setM] = useState("");
  const [err, setErr] = useState("");
  const [branch, setBranch] = useState("");
  const [branches, setBranches] = useState<Data["branches"]>([]); // the full list, kept while one branch is chosen
  useEffect(() => {
    api<Data>(`/api/dashboard${branch ? `?branch=${branch}` : ""}`)
      .then((x) => { setErr(""); setD(x); if (!branch) setBranches(x.branches); setM(x.months.length ? x.months[x.months.length - 1]._id : ""); })
      .catch((e) => setErr(e.message));
  }, [branch]);
  const cur = useMemo(() => d?.months.find((x) => x._id === m), [d, m]);

  if (!d) return err ? <Msg err={err} /> : <p className="text-sm text-slate-500">Loading dashboard...</p>;

  const keys: BandKey[] = ["high", "medium", "low"];
  const range = {
    high: `${inr(d.company.bandHigh)} and above`,
    medium: `${inr(d.company.bandLow)} to ${inr(d.company.bandHigh - 1)}`,
    low: `Below ${inr(d.company.bandLow)}`,
  };
  const maxDept = Math.max(1, ...d.depts.map((x) => x.amount));
  const trend = d.months.slice(-6).map((x) => ({ label: shortMonth(x._id), a: x.gross, b: x.net }));
  const pay = d.headcount.withSalary || 1;

  return (
    <>
      <PageHeader
        title="Dashboard"
        subtitle={branches.length === 1 ? branches[0].name : branch ? branches.find((b) => b.id === branch)?.name : `${d.company.name || "Company"}, all ${d.acc.hrAll || d.acc.md || d.acc.fin ? "" : "your "}branches`}
        actions={<>
          {branches.filter((b) => b.id).length > 1 && (
            <select aria-label="Branch" value={branch} onChange={(e) => setBranch(e.target.value)} className={inputCls + " !w-52"}>
              <option value="">All branches</option>
              {branches.filter((b) => b.id).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          )}
          {d.months.length > 0 && (
            <select aria-label="Month" value={m} onChange={(e) => setM(e.target.value)} className={inputCls + " !w-48"}>
              {[...d.months].reverse().map((x) => <option key={x._id} value={x._id}>{monthName(x._id)}</option>)}
            </select>
          )}
        </>}
      />
      <Msg err={err} />
      <NextPayoutBanner /> {/* shows nothing for people without payment rights */}

      {d.lastBackup !== undefined && (!d.lastBackup || now - new Date(d.lastBackup).getTime() > 30 * 86400e3) && (
        <p className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <span>{d.lastBackup ? "Your last backup is more than 30 days old." : "You have never downloaded a backup."} The free database plan does not back up your data.</span>
          <a href="/api/backup" className="font-semibold underline">Download backup now</a>
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Employees" value={d.headcount.active} sub={`${d.headcount.left} left, ${d.headcount.invited} not signed in yet`} />
        <Stat tone="accent" label="In today" value={d.today.present} sub={`of ${d.headcount.active}`} />
        <Stat tone="amber" label="Requests waiting" value={d.today.pending} sub="Leave, claims and loans not decided yet" />
        {d.seePay && <Stat tone="slate" label="Monthly salary commitment" value={short(d.commitment)} sub={`Gross, ${d.headcount.withSalary} employees with salary set`} />}
        {d.seeTotals && <>
          <Stat tone="accent" label={cur ? `Net payout, ${shortMonth(cur._id)}` : "Net payout"} value={cur ? short(cur.net) : "-"} sub={cur ? `Gross ${short(cur.gross)}` : "No payslips generated yet"} />
          <Stat tone="amber" label="Total employer cost (CTC)" value={cur ? short(cur.ctc) : "-"} sub={cur ? `Includes employer PF ${short(cur.pfR + cur.esiR)} and admin ${short(cur.adm)}` : undefined} />
        </>}
      </div>

      {!branch && branches.length > 1 && (
        <div className="mt-6">
          <Card flush title="Branch by branch" subtitle="Choose a branch to see only its numbers">
            <div className="overflow-x-auto">
              <table className="w-full whitespace-nowrap text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500">
                  <tr><th className="px-5 py-2.5">Branch</th><th className="px-3 text-right">People</th><th className="px-3 text-right">In today</th><th className="px-3 text-right">Requests waiting</th>{d.seePay && <th className="px-5 text-right">Monthly gross</th>}</tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {branches.map((b) => (
                    <tr key={b.id || "none"}>
                      <td className="px-5 py-3">{b.id ? <button type="button" onClick={() => setBranch(b.id)} className="font-medium text-brand-700 hover:text-brand-800">{b.name}</button> : <span className="text-slate-500">{b.name}</span>}{b.isMain && <span className="ml-2"><Badge tone="blue">Main</Badge></span>}</td>
                      <td className="px-3 text-right tabular-nums">{b.people}</td>
                      <td className="px-3 text-right tabular-nums">{b.present}</td>
                      <td className="px-3 text-right tabular-nums">{b.pending}</td>
                      {d.seePay && <td className="px-5 text-right tabular-nums">{b.commitment === null ? "-" : short(b.commitment)}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {d.seeTotals && <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2" title="Payroll trend" subtitle="Gross salary and net pay, last 6 months">
          {trend.length ? <TrendChart data={trend} /> : <Empty title="No payroll data yet" text="Generate payslips from the Payroll page to see the trend." />}
        </Card>
        <Card title="Payroll status" subtitle={cur ? monthName(cur._id) : "Select a month"}>
          {cur ? (
            <div className="space-y-5">
              {[["Payslips published", cur.pub, "bg-brand-600"], ["Salary credited", cur.paid, "bg-accent-500"], ["PF deposited", cur.pfDone, "bg-amber-500"]].map(([t, v, c]) => (
                <div key={t as string}>
                  <p className="mb-1.5 text-xs font-medium text-slate-600">{t as string}</p>
                  <Progress value={v as number} total={cur.n} cls={c as string} />
                </div>
              ))}
            </div>
          ) : <Empty title="Nothing to show" />}
        </Card>
      </div>}

      {d.seePay && <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card title="Pay bands" subtitle="Current monthly gross of active employees">
          <StackBar parts={keys.map((k) => ({ value: d.bands[k].count, cls: dot[k], label: label[k] }))} />
          <div className="mt-4 divide-y divide-slate-100">
            {keys.map((k) => (
              <div key={k} className="flex items-center justify-between gap-3 py-3">
                <div className="flex items-center gap-3">
                  <i className={`h-2.5 w-2.5 rounded-sm ${dot[k]}`} />
                  <div>
                    <p className="text-sm font-medium text-slate-900">{label[k]}</p>
                    <p className="text-xs text-slate-500">{range[k]}</p>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-sm font-semibold text-slate-900">{d.bands[k].count} <span className="font-normal text-slate-500">({Math.round((d.bands[k].count / pay) * 100)}%)</span></p>
                  <p className="text-xs text-slate-500">{short(d.bands[k].amount)} per month</p>
                </div>
              </div>
            ))}
          </div>
        </Card>
        <Card title="Cost by department" subtitle="Monthly gross commitment">
          {d.depts.length ? (
            <div className="space-y-4">
              {d.depts.slice(0, 7).map((x) => (
                <div key={x.name}>
                  <div className="mb-1 flex justify-between text-xs">
                    <span className="font-medium text-slate-700">{x.name} <span className="font-normal text-slate-400">({x.count})</span></span>
                    <span className="text-slate-500">{short(x.amount)}</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand-500" style={{ width: `${(x.amount / maxDept) * 100}%` }} /></div>
                </div>
              ))}
            </div>
          ) : <Empty title="No department data" text="Add a department on each employee to see this." />}
        </Card>
      </div>}

      {(d.seePay || d.seeTotals) && <div className="mt-6 grid gap-6 lg:grid-cols-3">
        {d.seePay && <Card className="lg:col-span-2" flush title="Highest paid" subtitle="Top 5 by monthly gross">
          {d.top.length ? (
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500">
                <tr><th className="px-5 py-2.5">#</th><th>Employee</th><th className="hidden sm:table-cell">Role</th><th className="text-right">Monthly gross</th><th className="px-5 text-right">Band</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {d.top.map((t, i) => (
                  <tr key={t.id}>
                    <td className="px-5 py-3 text-slate-400">{i + 1}</td>
                    <td><div className="flex items-center gap-3"><Avatar name={t.name} /><div><p className="font-medium text-slate-900">{t.name}</p><p className="text-xs text-slate-500">{t.eid}</p></div></div></td>
                    <td className="hidden text-slate-600 sm:table-cell">{[t.desig, t.dept].filter(Boolean).join(", ") || "-"}</td>
                    <td className="text-right font-semibold text-slate-900">{inr(t.gross)}</td>
                    <td className="px-5 text-right"><Badge tone={tone[t.band]}>{label[t.band]}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <Empty title="No salaries set yet" />}
        </Card>}
        {d.seeTotals && <Card title="Statutory and deductions" subtitle={cur ? monthName(cur._id) : undefined}>
          {cur ? (
            <dl className="divide-y divide-slate-100 text-sm">
              {[["Employee PF", cur.pfE], ["Employer PF", cur.pfR], ["ESIC (employee + employer)", cur.esiE + cur.esiR], ["Professional tax", cur.ptax], ["Admin charges", cur.adm], ["Advances recovered", cur.adv]].map(([k, v]) => (
                <div key={k as string} className="flex justify-between py-2.5"><dt className="text-slate-600">{k as string}</dt><dd className="font-medium text-slate-900">{inr(v as number)}</dd></div>
              ))}
            </dl>
          ) : <Empty title="Nothing to show" />}
        </Card>}
      </div>}
      {d.acc.hrAll && !branch && <StorageCard />}
    </>
  );
}
