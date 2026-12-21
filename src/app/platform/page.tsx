"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/client";
import { Badge, Btn, Card, Empty, Msg, PageHeader, Stat, inputCls } from "@/components/ui";

type Row = { id: string; name: string; created: string; contact: string; employees: number; seats: number; staff: number; files: number; bytes: number;
  suspended: { at: string; reason: string } | null; deletion: { at: string; due: string } | null; hold: { at: string; reason: string } | null };
type Action = "suspend" | "resume" | "hold" | "release" | "purge";
const TITLE: Record<Action, string> = { suspend: "Suspend", resume: "Resume", hold: "Legal hold", release: "Release legal hold", purge: "Delete now" };
const HELP: Record<Action, string> = {
  suspend: "Everyone in this company is signed out and can't sign in until you resume it. Their data is kept.",
  resume: "They can sign in again straight away.",
  hold: "Nothing of this company can be deleted while the hold is on: they can't schedule deletion and scheduled deletions wait.",
  release: "Deletion becomes possible again. A deletion they scheduled earlier goes ahead once its date has passed.",
  purge: "Their 30-day wait is over. This removes every record, their Layerix files and their encryption key, for good.",
};
const DONE: Record<Action, string> = { suspend: "suspended, everyone is signed out", resume: "active again", hold: "on legal hold", release: "legal hold released", purge: "deleted" };
const day = (d: string) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const size = (b: number) => (b < 1024 * 1024 ? `${Math.ceil(b / 1024)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

export default function PlatformPage() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [q, setQ] = useState("");
  const [act, setAct] = useState<{ row: Row; action: Action } | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const load = useCallback(() => api<{ rows: Row[] }>("/api/platform/companies").then((r) => setRows(r.rows)).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);

  const shown = useMemo(() => (rows ?? []).filter((r) => !q || `${r.name} ${r.contact}`.toLowerCase().includes(q.toLowerCase())), [rows, q]);
  const totals = useMemo(() => (rows ?? []).reduce((a, r) => ({ cos: a.cos + 1, seats: a.seats + r.seats, emps: a.emps + r.employees, bytes: a.bytes + r.bytes, susp: a.susp + (r.suspended ? 1 : 0) }), { cos: 0, seats: 0, emps: 0, bytes: 0, susp: 0 }), [rows]);

  async function run() {
    if (!act) return;
    setErr(""); setOk(""); setBusy(true);
    try {
      await api(`/api/platform/companies/${act.row.id}`, "POST", { action: act.action, reason });
      setOk(`${act.row.name}: ${DONE[act.action]}.`);
      setAct(null); setReason(""); await load();
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }

  return (
    <>
      <PageHeader title="Companies" subtitle="Size and status of every company on this install. Employee records are not visible here, and every view and action is logged." />
      <Msg err={err} ok={ok} />
      <div className="mb-6 grid gap-4 sm:grid-cols-4">
        <Stat label="Companies" value={totals.cos} />
        <Stat label="Seats this month" value={totals.seats} sub={`${totals.emps} active employees`} />
        <Stat label="Layerix storage" value={size(totals.bytes)} />
        <Stat label="Suspended" value={totals.susp} tone={totals.susp ? "amber" : "brand"} />
      </div>
      {act && (
        <Card className="mb-6" title={`${TITLE[act.action]}: ${act.row.name}`} subtitle={HELP[act.action]}>
          <label className="block text-sm text-slate-700">Reason (recorded in your log{act.action !== "purge" ? " and theirs" : ""})
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} className={`${inputCls} mt-1`} />
          </label>
          <div className="mt-3 flex gap-2">
            <Btn type="button" variant={act.action === "suspend" || act.action === "purge" ? "danger" : "pri"} disabled={busy || reason.trim().length < 5} onClick={run}>Confirm</Btn>
            <Btn type="button" variant="ghost" onClick={() => { setAct(null); setReason(""); }}>Cancel</Btn>
          </div>
        </Card>
      )}
      <Card flush title="All companies" right={<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or contact" aria-label="Search companies" className={`${inputCls} w-56`} />}>
        {rows && !shown.length ? <Empty title="No companies match" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wider text-slate-500">
                <th className="px-4 py-2.5">Company</th><th className="px-4 py-2.5">Since</th><th className="px-4 py-2.5 text-right">Employees</th><th className="px-4 py-2.5 text-right" title="People on the books at any point this month, or paid this month">Seats this month</th><th className="px-4 py-2.5 text-right">Admins</th><th className="px-4 py-2.5 text-right">Files</th><th className="px-4 py-2.5">Status</th><th className="px-4 py-2.5" />
              </tr></thead>
              <tbody>
                {shown.map((r) => {
                  const due = r.deletion && new Date(r.deletion.due) <= new Date();
                  return (
                    <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                      <td className="px-4 py-3"><p className="font-medium text-slate-900">{r.name}</p><p className="text-xs text-slate-500">{r.contact || "no admin"}</p></td>
                      <td className="px-4 py-3 text-slate-600">{day(r.created)}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{r.employees}</td>
                      <td className="px-4 py-3 text-right tabular-nums font-medium">{r.seats}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{r.staff}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-600">{r.files ? `${r.files} · ${size(r.bytes)}` : "0"}</td>
                      <td className="px-4 py-3 space-x-1">
                        {r.suspended ? <Badge tone="amber">Suspended</Badge> : <Badge tone="green">Active</Badge>}
                        {r.hold && <Badge tone="slate">Legal hold</Badge>}
                        {r.deletion && <Badge tone="red">{due ? "Deletion due" : `Deletes ${day(r.deletion.due)}`}</Badge>}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {r.suspended
                          ? <Btn type="button" variant="sec" onClick={() => setAct({ row: r, action: "resume" })}>Resume</Btn>
                          : <Btn type="button" variant="ghost" onClick={() => setAct({ row: r, action: "suspend" })}>Suspend</Btn>}
                        <Btn type="button" variant="ghost" className="ml-2" onClick={() => setAct({ row: r, action: r.hold ? "release" : "hold" })}>{r.hold ? "Release hold" : "Legal hold"}</Btn>
                        {due && !r.hold && <Btn type="button" variant="danger" className="ml-2" onClick={() => setAct({ row: r, action: "purge" })}>Delete now</Btn>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!rows && <p className="px-4 py-6 text-sm text-slate-500">Loading...</p>}
          </div>
        )}
      </Card>
    </>
  );
}
