"use client";
import { useState } from "react";
import { api } from "@/lib/client";
import { Badge, Btn, Card, Check, Empty, Input, Msg, PageHeader, Stat, inputCls } from "./ui";
import { Icon } from "./icons";
import { useApi, useSubmit, type Any } from "./hooks";
import { fmtDate, inr } from "@/lib/fmt";

// Payout calendar: when salary and claims are paid out, reminders, and the settled-till report.

const SOURCES = [["salary", "Salary"], ["expense", "Expense claims"], ["reimbursement", "Reimbursements"], ["loan", "Loans and advances"]] as const;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const blank = { name: "", sources: ["expense", "reimbursement", "loan"], freq: "monthly", days: [5, 20], weekday: 5, anchor: "", time: "10:00", cutoffDays: 2, remindDays: 3, scope: "all", scopeIds: [] as string[], active: true };
const monthStart = (d = new Date()) => new Date(Date.UTC(d.getFullYear(), d.getMonth(), 1)).toISOString().slice(0, 10);
const monthEnd = (d = new Date()) => new Date(Date.UTC(d.getFullYear(), d.getMonth() + 1, 0)).toISOString().slice(0, 10);

/** "Next payout 5 Jan: 14 payments, Rs 86,400" (used on the dashboard and the Payments screen too). */
export function NextPayoutBanner() {
  const { data } = useApi<Any>("/api/payouts/next");
  const items: Any[] = data?.items ?? [];
  if (!items.length) return null;
  return (
    <div className="mb-6 grid animate-fade gap-3 sm:grid-cols-2">
      {items.slice(0, 2).map((x) => (
        <div key={x.id} className="flex items-center gap-4 rounded-xl border border-brand-100 bg-gradient-to-r from-brand-50 to-white px-4 py-3">
          <div className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-lg bg-brand-700 text-white shadow-sm">
            <span className="text-[10px] uppercase leading-none tracking-wide text-brand-100">{new Date(x.date + "T00:00:00Z").toLocaleString("en-IN", { month: "short", timeZone: "UTC" })}</span>
            <span className="font-serif text-lg font-semibold leading-tight">{Number(x.date.slice(8))}</span>
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-slate-900">Next payout: {x.name}</p>
            <p className="text-xs text-slate-500">{fmtDate(x.date)} at {x.time} · {x.n} payment(s) · <span className="font-semibold tabular-nums text-brand-800">{inr(x.amount)}</span>{x.unbatched ? ` · ${x.unbatched} not in a batch yet` : ""}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function PayoutsView() {
  const { data, err, reload } = useApi<Any>("/api/payouts");
  const [edit, setEdit] = useState<Any | null>(null);
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const { run, busy } = useSubmit();

  const save = () => run(async () => {
    setMsg({ err: "", ok: "" });
    try {
      const body = { ...edit, days: edit.freq === "monthly" ? edit.days : undefined, anchor: edit.freq === "fortnightly" ? edit.anchor : undefined, weekday: edit.freq === "weekly" ? Number(edit.weekday) : undefined };
      const j = await api<Any>(edit.id ? `/api/payouts/${edit.id}` : "/api/payouts", edit.id ? "PUT" : "POST", body);
      setMsg({ err: "", ok: `Saved. ${j.moved ? `${j.moved} waiting payment(s) moved to their new payout date.` : ""}` });
      setEdit(null); reload();
    } catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });

  return (
    <>
      <PageHeader title="Payout calendar" subtitle="When salary and claims are paid out. Items approved before a payout's cut-off join it; HR and finance are reminded before each payout."
        actions={data?.canEdit && <Btn onClick={() => setEdit({ ...blank })}><Icon name="plus" className="h-4 w-4" />New schedule</Btn>} />
      <Msg err={err || msg.err} ok={msg.ok} />
      <NextPayoutBanner />

      {edit && <ScheduleForm v={edit} set={setEdit} busy={busy} save={save} lists={data} />}

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3" flush title="Schedules" subtitle="The most specific schedule wins: chosen people, then department, then branch, then everyone.">
          {(data?.schedules ?? []).map((s: Any) => (
            <div key={s.id} className={`flex flex-wrap items-start gap-3 border-b border-slate-100 px-5 py-4 last:border-0 ${s.active ? "" : "opacity-60"}`}>
              <div className="min-w-0 flex-1">
                <p className="font-serif text-[15px] font-semibold text-slate-900">{s.name} {!s.active && <Badge tone="slate">Off</Badge>}</p>
                <p className="mt-0.5 text-sm text-slate-600">{s.text}</p>
                <p className="mt-1 text-xs text-slate-500">
                  Pays {s.sources.map((k: string) => SOURCES.find((x) => x[0] === k)?.[1]).join(", ")} · {s.scope === "all" ? "everyone" : `${s.scope}: ${s.scopeIds.join(", ")}`} · cut-off {s.cutoffDays} day(s) · reminder {s.remindDays} day(s) before
                </p>
                {s.active && s.next?.length > 0 && <p className="mt-2 flex flex-wrap gap-1.5">{s.next.map((d: string) => <Badge key={d} tone="blue">{fmtDate(d)}</Badge>)}</p>}
              </div>
              {data.canEdit && <Btn variant="sec" className="!py-1.5" onClick={() => setEdit({ ...blank, ...s, anchor: s.anchor ?? "", weekday: s.weekday ?? 5, days: s.days ?? [] })}>Edit</Btn>}
            </div>
          ))}
          {data && !data.schedules.length && <Empty title="No schedules" />}
        </Card>

        <Card className="lg:col-span-2" flush title="Next 90 days">
          <ul className="max-h-[28rem] overflow-y-auto">
            {(data?.days ?? []).map((d: Any) => (
              <li key={d.date} className="flex items-center gap-3 border-b border-slate-100 px-5 py-2.5 last:border-0">
                <span className="w-28 shrink-0 text-sm font-medium tabular-nums text-slate-900">{fmtDate(d.date)}</span>
                <span className="flex flex-wrap gap-1.5">{d.items.map((x: Any) => <Badge key={x.id} tone={/salary/i.test(x.name) ? "blue" : "plum"}>{x.name} · {x.time}</Badge>)}</span>
              </li>
            ))}
          </ul>
          {data && !data.days.length && <Empty title="No payouts in the next 90 days" />}
        </Card>
      </div>

      {data && <DualLimit value={data.dualAbove} canEdit={data.canEdit} done={reload} />}
      <SettledReport groups={data?.schedules ?? []} />
    </>
  );
}

function ScheduleForm({ v, set, busy, save, lists }: { v: Any; set: (x: Any) => void; busy: boolean; save: () => void; lists: Any }) {
  const [dayText, setDayText] = useState((v.days ?? []).join(", "));
  const [q, setQ] = useState("");
  const opts: { id: string; label: string }[] = v.scope === "branch" ? (lists?.branches ?? []).map((n: string) => ({ id: n, label: n }))
    : v.scope === "dept" ? (lists?.departments ?? []).map((n: string) => ({ id: n, label: n }))
    : (lists?.people ?? []).map((p: Any) => ({ id: p.id, label: `${p.name}${p.eid ? ` (${p.eid})` : ""}` }));
  const pick = (id: string) => set({ ...v, scopeIds: v.scopeIds.includes(id) ? v.scopeIds.filter((x: string) => x !== id) : [...v.scopeIds, id] });
  const toggle = (k: string) => set({ ...v, sources: v.sources.includes(k) ? v.sources.filter((x: string) => x !== k) : [...v.sources, k] });
  const days = (t: string) => { setDayText(t); set({ ...v, days: [...new Set(t.split(/[\s,]+/).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 31))] }); };
  return (
    <Card className="mb-6 animate-rise" title={v.id ? `Edit: ${v.name}` : "New payout schedule"} subtitle="Pay once a month, several times a month, every week or every 14 days.">
      <div className="grid gap-4 md:grid-cols-3">
        <Input label="Name" value={v.name} onChange={(e) => set({ ...v, name: e.target.value })} placeholder="Reimbursements and claims" />
        <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">How often</span>
          <select className={inputCls} value={v.freq} onChange={(e) => set({ ...v, freq: e.target.value })}>
            <option value="monthly">Monthly, on chosen days</option><option value="weekly">Every week</option><option value="fortnightly">Every 14 days</option>
          </select>
        </label>
        {v.freq === "monthly" && <Input label="Days of the month" hint="One or more, e.g. 1 or 5, 20. 31 = last day." value={dayText} onChange={(e) => days(e.target.value)} />}
        {v.freq === "weekly" && (
          <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Weekday</span>
            <select className={inputCls} value={v.weekday} onChange={(e) => set({ ...v, weekday: Number(e.target.value) })}>{WEEKDAYS.map((w, i) => <option key={w} value={i}>{w}</option>)}</select>
          </label>
        )}
        {v.freq === "fortnightly" && <Input label="First payout date" type="date" value={v.anchor} onChange={(e) => set({ ...v, anchor: e.target.value })} />}
        <Input label="Payout time" type="time" value={v.time} onChange={(e) => set({ ...v, time: e.target.value })} hint="Reminders go out at this time too" />
        <Input label="Cut-off (days before payout)" type="number" min={0} max={30} value={v.cutoffDays} onChange={(e) => set({ ...v, cutoffDays: Number(e.target.value) })} hint="Approved later than this waits for the next payout" />
        <Input label="Remind (days before payout)" type="number" min={0} max={30} value={v.remindDays} onChange={(e) => set({ ...v, remindDays: Number(e.target.value) })} />
        <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Who it covers</span>
          <select className={inputCls} value={v.scope} onChange={(e) => set({ ...v, scope: e.target.value, scopeIds: [] })}>
            <option value="all">Everyone</option><option value="branch">A branch</option><option value="dept">A department</option><option value="people">Chosen people</option>
          </select>
        </label>
      </div>
      {v.scope !== "all" && (
        <div className="mt-4 rounded-lg border border-slate-200 p-3">
          <div className="mb-2 flex flex-wrap items-center gap-3">
            <p className="flex-1 text-xs font-medium text-slate-600">{v.scopeIds.length} chosen</p>
            {v.scope === "people" && <input className={`${inputCls} max-w-xs py-1.5`} placeholder="Search people" value={q} onChange={(e) => setQ(e.target.value)} />}
          </div>
          <div className="grid max-h-52 gap-1 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
            {opts.filter((o) => !q || o.label.toLowerCase().includes(q.toLowerCase())).slice(0, 300).map((o) => <Check key={o.id} label={o.label} checked={v.scopeIds.includes(o.id)} onChange={() => pick(o.id)} />)}
          </div>
          {!opts.length && <p className="text-xs text-slate-500">Nothing to choose from yet.</p>}
        </div>
      )}
      <div className="mt-4">
        <p className="mb-2 text-xs font-medium text-slate-600">Pays</p>
        <div className="flex flex-wrap gap-4">{SOURCES.map(([k, l]) => <Check key={k} label={l} checked={v.sources.includes(k)} onChange={() => toggle(k)} />)}</div>
        <p className="mt-2 text-xs text-slate-500">Salary and claims are always separate payments, even when one schedule pays both on the same day.</p>
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Btn disabled={busy} onClick={save}>Save schedule</Btn>
        {v.id && <Check label="Schedule is on" checked={v.active} onChange={() => set({ ...v, active: !v.active })} />}
        <Btn variant="ghost" onClick={() => set(null)}>Cancel</Btn>
      </div>
    </Card>
  );
}

/** Above this batch total, two different people must release a batch (neither of them the person who prepared it). */
function DualLimit({ value, canEdit, done }: { value: number; canEdit: boolean; done: () => void }) {
  const [v, setV] = useState(String(value || ""));
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const { run, busy } = useSubmit();
  const save = () => run(async () => {
    try { await api("/api/payouts/policy", "PUT", { dualAbove: Number(v || 0) }); setMsg({ err: "", ok: "Saved." }); done(); }
    catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });
  return (
    <Card className="mt-6" title="Second approval for large batches" subtitle="Above this total, two different people must release a batch, neither of them the person who prepared it.">
      <Msg err={msg.err} ok={msg.ok} />
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-56"><Input label="Batch total above (Rs)" type="number" min={0} value={v} disabled={!canEdit} onChange={(e) => setV(e.target.value)} hint="0 or empty = one releaser is enough" /></div>
        {canEdit && <Btn variant="sec" disabled={busy} onClick={save}>Save</Btn>}
        <p className="pb-2 text-sm text-slate-500">{value ? `Now: batches above ${inr(value)} need two releasers.` : "Now: off."}</p>
      </div>
    </Card>
  );
}

function SettledReport({ groups }: { groups: Any[] }) {
  const [f, setF] = useState({ from: monthStart(), to: monthEnd(), group: "" });
  const { data, err } = useApi<Any>(`/api/payouts/report?from=${f.from}&to=${f.to}${f.group ? `&group=${f.group}` : ""}`, [f.from, f.to, f.group]);
  const b = data?.buckets;
  return (
    <Card className="mt-6" title="Settled till" subtitle="Payments due in a date range: paid, pending (due, not paid), upcoming (due later) and still in approval."
      right={data?.settledTill && <Badge tone="green">Everything settled till {fmtDate(data.settledTill)}</Badge>}>
      <div className="mb-5 grid gap-3 sm:grid-cols-4">
        <Input label="From" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
        <Input label="To" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
        <label className="block sm:col-span-2"><span className="mb-1.5 block text-xs font-medium text-slate-600">Schedule</span>
          <select className={inputCls} value={f.group} onChange={(e) => setF({ ...f, group: e.target.value })}>
            <option value="">All schedules</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </label>
      </div>
      <Msg err={err} />
      {b && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Paid" value={inr(b.paid.amt)} sub={`${b.paid.n} payment(s)`} tone="accent" />
            <Stat label="Pending" value={inr(b.pending.amt)} sub={`${b.pending.n} due, not paid`} tone="gold" />
            <Stat label="Upcoming" value={inr(b.upcoming.amt)} sub={`${b.upcoming.n} due later`} tone="sapphire" />
            <Stat label="In approval" value={inr(b.inApproval.amt)} sub={`${b.inApproval.n} not yet approved`} tone="plum" />
          </div>
          <p className="mt-3 text-xs text-slate-500">Paid + pending + upcoming = <span className="font-semibold tabular-nums text-slate-700">{inr(data.approvedTotal)}</span>, all {data.approvedN} approved payment(s) due in this range.</p>

          {data.failed.length > 0 && (
            <div className="mt-5">
              <p className="mb-2 text-sm font-semibold text-red-700">Failed and waiting to be paid again ({data.failed.length})</p>
              <ul className="divide-y divide-slate-100 rounded-lg border border-red-100 text-sm">
                {data.failed.map((x: Any) => <li key={x.id} className="flex gap-3 px-3 py-2"><span className="flex-1 text-slate-700">{x.reason}</span><span className="text-xs text-slate-500">due {fmtDate(x.dueDate)}</span><span className="w-24 text-right tabular-nums">{inr(x.amount)}</span></li>)}
              </ul>
            </div>
          )}

          {data.batches.length > 0 && (
            <div className="mt-5 overflow-x-auto">
              <p className="mb-2 text-sm font-semibold text-slate-900">Batch reconciliation</p>
              <table className="w-full text-sm">
                <thead><tr className="border-b border-slate-100 text-xs text-slate-500"><th className="py-2 text-left font-medium">Batch</th><th className="text-right font-medium">Total</th><th className="text-right font-medium">Paid</th><th className="text-right font-medium">Failed</th><th className="text-right font-medium">Still open</th><th className="text-right font-medium">Status</th></tr></thead>
                <tbody>
                  {data.batches.map((x: Any) => (
                    <tr key={x.no} className="border-b border-slate-100">
                      <td className="py-2">#{x.no} <span className="text-xs text-slate-400">{x.n} line(s)</span></td>
                      <td className="text-right tabular-nums">{inr(x.total)}</td><td className="text-right tabular-nums text-accent-700">{inr(x.paid)}</td>
                      <td className="text-right tabular-nums text-red-700">{x.failed ? inr(x.failed) : "–"}</td><td className="text-right tabular-nums">{x.open ? inr(x.open) : "–"}</td>
                      <td className="text-right"><Badge tone={x.settled ? "green" : "amber"}>{x.settled ? "Reconciled" : x.st}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
