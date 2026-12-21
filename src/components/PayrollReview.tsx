"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/client";
import { inr, monthName } from "@/lib/fmt";
import { Badge, Btn, Card, Empty, PageHeader, Stat, btnCls, inputCls } from "./ui";
import { useApi, useSubmit, type Any } from "./hooks";
import { SUB_TONE } from "./PayrollSubmit";

const when = (d?: string) => (d ? new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

/**
 * Phase 6: Finance's side of the monthly hand-off. A list of what branch HR has sent (waiting on top); opening one
 * shows its totals and people, the register download, and Confirm (publishes, enters the payment queue) or Return.
 */
export default function PayrollReview() {
  const sp = useSearchParams(), router = useRouter(), path = usePathname();
  const id = sp.get("id");
  const [tab, setTab] = useState<"" | "submitted">("submitted");
  const list = useApi<Any>(id ? null : `/api/paysubs/review${tab ? `?st=${tab}` : ""}`, [tab]);
  const open = (x: string | null) => router.push(x ? `${path}?id=${x}` : path);

  if (id) return <Detail id={id} back={() => open(null)} />;
  return (
    <div className="animate-fade">
      <PageHeader title="Payroll from HR" subtitle="Each branch's monthly payroll, sent by HR for Finance to confirm before salaries are paid." />
      <div className="mb-4 flex gap-2">
        {([["submitted", "Waiting for you"], ["", "All"]] as const).map(([k, l]) => (
          <button key={k} type="button" onClick={() => setTab(k)} className={`rounded-full px-3 py-1.5 text-sm font-medium transition ${tab === k ? "bg-brand-600 text-white shadow-sm" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"}`}>
            {l}{k === "submitted" && list.data?.waiting ? ` (${list.data.waiting})` : ""}
          </button>
        ))}
      </div>
      {list.err && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{list.err}</p>}
      <Card flush>
        {!list.data ? <p className="p-6 text-sm text-slate-500">Loading…</p> : !list.data.items.length ? (
          <Empty title={tab ? "Nothing waiting" : "No payroll sent yet"} text="When HR submits a branch's payroll it shows up here, and you get an email." />
        ) : (
          <ul className="divide-y divide-slate-100">
            {list.data.items.map((s: Any) => (
              <li key={s._id}>
                <button type="button" onClick={() => open(s._id)} className="flex w-full flex-wrap items-center gap-3 px-5 py-3.5 text-left transition hover:bg-slate-50">
                  <Badge tone={SUB_TONE[s.st] ?? "slate"}>{s.label}</Badge>
                  <span className="min-w-40 font-medium text-slate-900">{s.unit}</span>
                  <span className="text-sm text-slate-600">{monthName(s.m)}</span>
                  <span className="text-sm text-slate-500">{s.n} people</span>
                  <span className="ml-auto text-sm font-semibold text-slate-900">{inr(s.totals?.net)}</span>
                  <span className="w-full text-xs text-slate-400">Sent by {s.bn} · {when(s.at)}{s.warn ? ` · ${s.warn} warning(s) in the check` : ""}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function Detail({ id, back }: { id: string; back: () => void }) {
  const { data, err, reload } = useApi<Any>(`/api/paysubs/${id}`, [id]);
  const { run, busy } = useSubmit();
  const [why, setWhy] = useState("");
  const [mode, setMode] = useState<"" | "return">("");
  const [msg, setMsg] = useState({ err: "", ok: "" });
  if (err) return <div className="animate-fade"><Btn variant="ghost" onClick={back}>← All payroll</Btn><p className="mt-4 text-sm text-red-700">{err}</p></div>;
  if (!data) return <p className="text-sm text-slate-500">Loading…</p>;
  const s = data.sub;
  const act = (b: Any, ok: string) => run(async () => {
    try { await api(`/api/paysubs/${id}`, "POST", b); setMsg({ err: "", ok }); setMode(""); setWhy(""); reload(); }
    catch (e) { setMsg({ err: (e as Error).message, ok: "" }); }
  });
  const canReturn = data.canDecide && (s.st === "submitted" || s.st === "confirmed");

  return (
    <div className="animate-fade">
      <button type="button" onClick={back} className="mb-3 text-sm font-medium text-brand-700 hover:underline">← All payroll</button>
      <PageHeader title={`${s.unit}: ${monthName(s.m)}`} subtitle={`Sent by ${s.bn} on ${when(s.at)}${s.note ? `. Note: ${s.note}` : ""}`}
        actions={<>
          <Badge tone={SUB_TONE[s.st] ?? "slate"}>{s.label}</Badge>
          <a className={btnCls("sec")} href={`/api/paysubs/${id}/register?format=xlsx`}>Download register</a>
        </>} />
      {msg.err && <p className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 animate-fade">{msg.err}</p>}
      {msg.ok && <p className="mb-4 rounded-lg border border-accent-100 bg-accent-50 px-3 py-2 text-sm text-accent-700 animate-fade">{msg.ok}</p>}
      {data.changed && <p className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">The payslips no longer add up to what was sent ({data.changed}). Return it to HR.</p>}
      {s.why && <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">{s.st === "returned" ? "Returned" : "Note"} by {s.dbn}: {s.why}</p>}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="People" value={s.n} sub={s.warn ? `${s.warn} warning(s) in HR's check` : "Pre-payroll check clean"} tone="slate" />
        <Stat label="Gross pay" value={inr(s.totals?.gross)} tone="sapphire" />
        <Stat label="Net pay to employees" value={inr(s.totals?.net)} sub={`Deductions ${inr(s.totals?.ded)}`} tone="accent" />
        <Stat label="Employer contributions" value={inr(s.totals?.er)} sub="PF, ESIC, admin, EDLI, LWF" tone="gold" />
      </div>

      {(data.canDecide || data.canWithdraw) && (s.st === "submitted" || s.st === "confirmed") && (
        <Card className="mt-6" title={s.st === "submitted" ? "Your decision" : "Reopen"} subtitle={s.st === "submitted"
          ? "Confirming publishes these payslips to employees and puts the salaries in the payment queue."
          : "Only while no salary in it is paid or inside a payment batch: the payslips go back to HR as drafts."}>
          {mode === "return" ? (
            <div className="space-y-2 animate-fade">
              <textarea className={inputCls} rows={2} maxLength={300} placeholder="What should HR fix? (they get this by email)" value={why} onChange={(e) => setWhy(e.target.value)} />
              <div className="flex gap-2">
                <Btn variant="danger" disabled={busy || !why.trim()} onClick={() => act({ ok: false, why }, "Returned to HR with your reason.")}>{s.st === "submitted" ? "Return to HR" : "Reopen and return"}</Btn>
                <Btn variant="ghost" onClick={() => setMode("")}>Cancel</Btn>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {data.canDecide && s.st === "submitted" && <Btn disabled={busy || !!data.changed} onClick={() => act({ ok: true }, "Confirmed: payslips published, salaries in the payment queue.")}>{busy ? "Confirming…" : `Confirm ${inr(s.totals?.net)}`}</Btn>}
              {canReturn && <Btn variant="sec" onClick={() => setMode("return")}>{s.st === "submitted" ? "Return to HR" : "Reopen"}</Btn>}
              {data.canWithdraw && <Btn variant="ghost" disabled={busy} onClick={() => act({ action: "withdraw" }, "Withdrawn.")}>Withdraw (HR)</Btn>}
              {!data.canDecide && s.st === "submitted" && <p className="self-center text-xs text-slate-500">Someone in Finance other than the sender decides on this.</p>}
            </div>
          )}
        </Card>
      )}

      <Card className="mt-6" flush title="People" subtitle={s.st === "settled" ? `Every salary paid${s.setAt ? ` (${when(s.setAt)})` : ""}` : undefined}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wider text-slate-500">
              <tr><th className="px-5 py-2.5">Employee</th><th className="px-3 py-2.5">Period</th><th className="px-3 py-2.5 text-right">Gross</th><th className="px-3 py-2.5 text-right">Deductions</th><th className="px-3 py-2.5 text-right">Net</th><th className="px-5 py-2.5">Paid</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.rows.map((r: Any) => (
                <tr key={r._id} className="hover:bg-slate-50/60">
                  <td className="px-5 py-2"><p className="font-medium text-slate-900">{r.name}</p><p className="text-xs text-slate-400">{r.eid}</p></td>
                  <td className="px-3 py-2 text-slate-500">{r.period || "Month"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{inr(r.gross)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-500">{inr(r.ded)}</td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums">{inr(r.net)}</td>
                  <td className="px-5 py-2">{r.paid ? <Badge tone="green">Paid</Badge> : <span className="text-xs text-slate-400">Not yet</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
