"use client";
import { FormEvent, ReactNode, useState } from "react";
import { api } from "@/lib/client";
import { Badge, Btn, Card, Empty, Input, Msg, PageHeader, inputCls } from "./ui";
import { useApi, useSubmit, type Any } from "./hooks";
import { fmtDate, inr, monthName } from "@/lib/fmt";
import { ATT_LABEL } from "@/lib/consts";

export type FieldDef = { k: string; label: string; kind: "text" | "number" | "date" | "select" | "area"; options?: { v: string; l: string }[]; required?: boolean; hint?: string; show?: (f: Record<string, string>) => boolean };

export function StatusBadge({ r }: { r: Any }) {
  const m: Record<string, ["green" | "amber" | "red" | "slate" | "blue", string]> = {
    pending: ["amber", "Pending"], approved: ["green", "Approved"], rejected: ["red", "Rejected"], cancelled: ["slate", "Cancelled"],
    paid: ["blue", "Paid"], open: ["amber", "Open"], answered: ["blue", "Answered"], closed: ["slate", "Closed"],
  };
  const [tone, label] = m[r.st] ?? ["slate", r.st];
  return <Badge tone={tone}>{label}</Badge>;
}

export function Steps({ r }: { r: Any }) {
  if (r.ty === "help") return null;
  const who: Record<string, string> = { mgr: "Manager", hr: "HR", line_manager: "Manager", team_lead: "Team lead", dept_manager: "Dept manager", branch_manager: "Branch manager", main_manager: "Main branch manager", finance: "Finance", role: "Approver" };
  return (
    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
      {r.steps.map((s: Any, i: number) => (
        <span key={i} className={s.st === "approved" ? "text-accent-700" : s.st === "rejected" ? "text-red-700" : ""}>
          {who[s.r] ?? "Approver"}{s.un ? ` (${s.un})` : ""}: {s.st === "pending" ? (s.esc ? "waiting, overdue" : "waiting") : `${s.st}${s.bn ? ` by ${s.bn}` : ""}${s.oboN ? ` for ${s.oboN}` : ""}`}{s.nt ? ` ("${s.nt}")` : ""}
        </span>
      ))}
      {r.pay?.ref && <span className="text-brand-700">Paid {fmtDate(r.pay.on)}, ref {r.pay.ref}</span>}
    </div>
  );
}

/** "2026-11-03" as "Tue 3". */
export const dayName = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", timeZone: "UTC" });

export function describe(r: Any): { title: string; lines: string[] } {
  const d = r.d || {};
  if (r.ty === "leave") return { title: `${d.c}: ${fmtDate(d.from)}${d.to !== d.from ? ` to ${fmtDate(d.to)}` : d.half ? ` (${d.half === "am" ? "first" : "second"} half)` : ""}`, lines: [`${d.days} day(s)`, d.why].filter(Boolean) };
  if (r.ty === "att") return { title: `Attendance: ${d.n} day${d.n === 1 ? "" : "s"} in ${monthName(d.m)} as ${(ATT_LABEL[d.s] ?? d.s).toLowerCase()}`, lines: [(d.days ?? []).map(dayName).join(", "), d.tin || d.tout ? `${d.tin || "?"} to ${d.tout || "?"} each day` : "", d.why].filter(Boolean) };
  if (r.ty === "exp") return { title: `Expense claim: ${inr(d.amt)}${r.st !== "pending" && d.apAmt != null && d.apAmt !== d.amt ? ` (approved ${inr(d.apAmt)})` : ""}`, lines: [`${d.lines?.length ?? 0} line(s), ${fmtDate(d.from)} to ${fmtDate(d.to)}`, d.title].filter(Boolean) };
  if (r.ty === "reimb") return { title: `${d.cat}: ${inr(d.amt)}`, lines: [`Bill date ${fmtDate(d.date)}`, d.billNo && `Bill no. ${d.billNo}`, d.note].filter(Boolean) };
  if (r.ty === "loan") return { title: `${d.kind === "advance" ? "Salary advance" : "Loan"}: ${inr(d.amt)}`, lines: [`${d.months} month(s), EMI ${inr(d.emi)}`, d.start && `EMI starts ${d.start}`, d.why].filter(Boolean) };
  return { title: d.sub, lines: [d.cat] };
}

export function Thread({ r, onSent }: { r: Any; onSent: () => void }) {
  const [t, setT] = useState("");
  const [err, setErr] = useState("");
  const { run, busy } = useSubmit();
  const send = (e: FormEvent) => { e.preventDefault(); return run(async () => { try { await api(`/api/requests/${r._id}/comment`, "POST", { t }); setT(""); setErr(""); onSent(); } catch (x) { setErr((x as Error).message); } }); };
  return (
    <div className="mt-3 space-y-2 rounded-lg bg-slate-50 p-3 text-sm">
      <p className="whitespace-pre-wrap text-slate-700">{r.d.body}</p>
      {(r.cm ?? []).map((c: Any, i: number) => (
        <div key={i} className={`rounded-md px-3 py-2 ${c.hr ? "bg-brand-50 text-brand-900" : "bg-white ring-1 ring-slate-200"}`}>
          <p className="text-xs font-medium text-slate-500">{c.bn}{c.hr ? " (HR)" : ""}</p>
          <p className="whitespace-pre-wrap">{c.t}</p>
        </div>
      ))}
      {r.st !== "closed" && (
        <form onSubmit={send} className="flex gap-2 pt-1">
          <input value={t} onChange={(e) => setT(e.target.value)} placeholder="Write a reply" className={inputCls} required />
          <Btn disabled={busy}>Send</Btn>
        </form>
      )}
      {err && <p className="text-xs text-red-600">{err}</p>}
    </div>
  );
}

export default function RequestPage({ ty, title, subtitle, fields, aside, submitLabel = "Submit request", info }: {
  ty: string; title: string; subtitle: string; fields: FieldDef[]; aside?: (d: Any) => ReactNode; submitLabel?: string; info?: ReactNode;
}) {
  const { data, err: loadErr, reload } = useApi<Any>(`/api/requests?ty=${ty}`);
  const [f, setF] = useState<Record<string, string>>({});
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const { run, busy } = useSubmit();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    return run(async () => {
      setErr(""); setOk("");
      try { await api("/api/requests", "POST", { ty, ...f }); setF({}); setOk("Submitted. You will get an email when it is decided."); reload(); }
      catch (x) { setErr((x as Error).message); }
    });
  };
  const cancel = (id: string) => run(async () => { try { await api(`/api/requests/${id}/cancel`, "POST"); reload(); } catch (x) { setErr((x as Error).message); } });

  return (
    <>
      <PageHeader title={title} subtitle={subtitle} />
      <Msg err={err || loadErr} ok={ok} />
      <div className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-2">
          {data && aside?.(data)}
          <Card title="New request">
            <form onSubmit={submit} className="space-y-4">
              {fields.filter((x) => !x.show || x.show(f)).map((x) =>
                x.kind === "select" ? (
                  <label key={x.k} className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">{x.label}</span>
                    <select value={f[x.k] ?? ""} onChange={(e) => setF({ ...f, [x.k]: e.target.value })} className={inputCls} required={x.required}>
                      <option value="">Choose</option>{x.options?.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
                    </select>{x.hint && <span className="mt-1 block text-xs text-slate-500">{x.hint}</span>}</label>
                ) : x.kind === "area" ? (
                  <label key={x.k} className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">{x.label}</span>
                    <textarea rows={3} value={f[x.k] ?? ""} onChange={(e) => setF({ ...f, [x.k]: e.target.value })} className={inputCls} required={x.required} /></label>
                ) : (
                  <Input key={x.k} label={x.label} type={x.kind} value={f[x.k] ?? ""} onChange={(e) => setF({ ...f, [x.k]: e.target.value })} required={x.required} hint={x.hint} min={x.kind === "number" ? 0 : undefined} />
                )
              )}
              <Btn disabled={busy} className="w-full">{busy ? "Submitting..." : submitLabel}</Btn>
              {info}
            </form>
          </Card>
        </div>
        <Card className="lg:col-span-3" flush title="My requests">
          {(data?.items ?? []).map((r: Any) => {
            const d = describe(r);
            return (
              <div key={r._id} className="border-b border-slate-100 px-5 py-4 last:border-0">
                <div className="flex items-start justify-between gap-3">
                  <div><p className="text-sm font-medium text-slate-900">{d.title}</p>{d.lines.map((l, i) => <p key={i} className="text-xs text-slate-500">{l}</p>)}</div>
                  <div className="flex shrink-0 items-center gap-2">
                    <StatusBadge r={r} />
                    {(r.st === "pending" || (r.ty === "leave" && r.st === "approved" && r.d.from > new Date().toISOString().slice(0, 10))) && <button onClick={() => cancel(r._id)} className="text-xs font-medium text-red-600 hover:text-red-700">Cancel</button>}
                  </div>
                </div>
                <Steps r={r} />
                {r.ty === "help" && <Thread r={r} onSent={reload} />}
              </div>
            );
          })}
          {data && !data.items.length && <Empty title="Nothing here yet" text="Requests you raise will appear here with their approval status." />}
        </Card>
      </div>
    </>
  );
}
