"use client";
import { useState } from "react";
import { api } from "@/lib/client";
import { Badge, Btn, Card, Msg, inputCls } from "./ui";
import { useApi, useSubmit, type Any } from "./hooks";
import { StatusBadge, Steps, dayName, describe } from "./RequestPage";
import { monthName } from "@/lib/fmt";
import { addMonths } from "@/lib/dates";

const STATUS: Record<string, [string, string]> = {
  P: ["Present", "bg-accent-50 text-accent-700 ring-accent-100"], WFH: ["Work from home", "bg-sapphire-50 text-sapphire-700 ring-sapphire-100"],
  CS: ["Client site", "bg-plum-50 text-plum-700 ring-plum-100"], HD: ["Half day", "bg-amber-50 text-amber-800 ring-amber-200"], A: ["Absent", "bg-red-50 text-red-800 ring-red-200"],
};

const days = (n: number) => `${n} working day${n === 1 ? "" : "s"}`;

/**
 * mode "self": employee marks own days, and asks their manager about older ones. mode "fill": manager or HR fills days
 * for `uid` (reason required), one at a time or all missed ones together. `start` = month to open on, `onSaved` = tell the
 * page around it to reload.
 */
export default function AttendanceView({ uid, mode, start, onSaved }: { uid?: string; mode: "self" | "fill"; start?: string; onSaved?: () => void }) {
  const [m, setM] = useState(() => start || new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 7)); // else this IST month, read once
  const { data, err, reload } = useApi<Any>(`/api/attendance?m=${m}${uid ? `&uid=${uid}` : ""}`);
  const [day, setDay] = useState<string | null>(null);
  const [f, setF] = useState({ s: "P", tin: "", tout: "", why: "" });
  const [bulk, setBulk] = useState<{ days: string[]; s: string; why: string; tin: string; tout: string } | null>(null); // several missed days at once
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const [sent, setSent] = useState(0); // reloads the list of requests
  const { run, busy } = useSubmit();

  const att = new Map<string, Any>((data?.att ?? []).map((a: Any) => [a.d, a]));
  const hol = new Map<string, string>((data?.holidays ?? []).map((h: Any) => [h.d, h.n]));
  const leaves: Any[] = data?.leaves ?? [];
  const today: string = data?.today ?? "";
  const missed: string[] = data?.missed ?? [], asked: string[] = data?.asked ?? [], self = mode === "self", hr = data?.rights === "hr";
  const choices: string[] = (self ? data?.askable : data?.fillable) ?? []; // the missed days this person can do something about
  const daysIn = new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0).getDate();
  const lead = (new Date(m + "-01T00:00:00Z").getUTCDay() + 6) % 7; // week starts Monday
  const dow = (d: string) => new Date(d + "T00:00:00Z").getUTCDay();

  const back = (d: string) => Math.round((Date.parse(today) - Date.parse(d)) / 86400e3);
  function editable(d: string) {
    if (!data || data.locked || d > today) return false;
    const a = att.get(d);
    if (data.self) return back(d) <= data.policy.attDays && !(a && a.by);
    return hr || (data.rights === "mgr" && back(d) <= data.policy.mgrDays && (!a || a.by === data.me)); // a manager can change only their own marks
  }

  const post = (body: Record<string, unknown>, done: string) => run(async () => {
    setMsg({ err: "", ok: "" });
    try { await api("/api/attendance", "POST", { ...body, uid: mode === "fill" ? uid : undefined }); setMsg({ err: "", ok: done }); setDay(null); reload(); onSaved?.(); }
    catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });

  const fillMissed = () => bulk && run(async () => {
    setMsg({ err: "", ok: "" });
    try {
      const r = await api<{ marked: number }>("/api/attendance/fill", "POST", { uid, m, days: bulk.days, s: bulk.s, why: bulk.why });
      setMsg({ err: "", ok: `${r.marked} day${r.marked === 1 ? "" : "s"} marked as ${STATUS[bulk.s][0].toLowerCase()}. If payslips for ${monthName(m)} are already prepared, press "Sync attendance" on the Payroll page.` });
      setBulk(null); reload(); onSaved?.();
    } catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });
  const ask = () => bulk && run(async () => {
    setMsg({ err: "", ok: "" });
    try {
      const r = await api<{ to: string }>("/api/requests", "POST", { ty: "att", m, ...bulk });
      setMsg({ err: "", ok: `Sent to ${r.to}. The days are marked as soon as they approve.` });
      setBulk(null); reload(); setSent((n) => n + 1);
    } catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });
  const goMonth = (by: number) => { setM(addMonths(m, by)); setDay(null); setBulk(null); };

  const counts = { P: 0, WFH: 0, CS: 0, HD: 0 } as Record<string, number>;
  att.forEach((a) => { if (counts[a.s] !== undefined) counts[a.s]++; });
  const todayRec = att.get(today);

  return (
    <div className="space-y-6">
      <Msg err={err || msg.err} ok={msg.ok} />
      {mode === "self" && data && m === today.slice(0, 7) && (
        <Card title="Today" subtitle={new Date(today + "T00:00:00Z").toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })}>
          <div className="flex flex-wrap items-end gap-3">
            {!todayRec ? (
              <>
                <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Where are you working?</span>
                  <select value={f.s} onChange={(e) => setF({ ...f, s: e.target.value })} className={inputCls + " !w-52"}>
                    {["P", "WFH", "CS"].map((k) => <option key={k} value={k}>{STATUS[k][0]}</option>)}
                  </select></label>
                <Btn disabled={busy} onClick={() => post({ d: today, s: f.s, tin: "now" }, "Checked in")}>Check in now</Btn>
              </>
            ) : (
              <>
                <Badge tone="green">{STATUS[todayRec.s]?.[0]}</Badge>
                <span className="text-sm text-slate-600">In {todayRec.tin || "-"}{todayRec.tout ? `, out ${todayRec.tout}` : ""}</span>
                {!todayRec.tout && <Btn variant="sec" disabled={busy} onClick={() => post({ d: today, tout: "now" }, "Checked out")}>Check out now</Btn>}
              </>
            )}
          </div>
        </Card>
      )}

      <Card flush title={`${data?.target?.name ?? ""} ${monthName(m)}`.trim()}
        right={<div className="flex items-center gap-2">
          <button onClick={() => goMonth(-1)} className="rounded-lg border border-slate-300 px-3 py-1 text-sm hover:bg-slate-50">Previous</button>
          <button onClick={() => goMonth(1)} className="rounded-lg border border-slate-300 px-3 py-1 text-sm hover:bg-slate-50">Next</button>
        </div>}>
        {data?.locked && <p className="border-b border-amber-200 bg-amber-50 px-5 py-2 text-xs text-amber-800">Payroll for this month is locked, so attendance can no longer be changed.</p>}
        {!bulk && !data?.locked && (choices.length > 0 || (!self && missed.length > 0 && data?.rights)) && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-900">
            <span>{self ? `${days(choices.length)} you can no longer mark yourself. Each one counts as loss of pay until it is marked or covered by leave.`
              : choices.length ? `${days(choices.length)} not marked${choices.length < missed.length ? ` that you can mark (${missed.length} in all)` : ""}. Each one counts as loss of pay until it is marked or covered by leave.`
              : `${days(missed.length)} not marked, more than ${data.policy.mgrDays} days back. They can send you a request from their Attendance page, or HR can mark them.`}</span>
            {choices.length > 0 && <Btn variant="sec" onClick={() => { setDay(null); setMsg({ err: "", ok: "" }); setBulk({ days: choices, s: "P", why: "", tin: "", tout: "" }); }}>{self ? "Ask my manager to mark them" : "Mark missed days"}</Btn>}
          </div>
        )}
        {bulk && (
          <div className="border-b border-slate-200 px-5 py-4">
            <p className="text-sm font-medium text-slate-900">{self ? "Which days did you work?" : "Which days did they work?"}</p>
            <p className="mt-0.5 text-xs text-slate-500">Weekly offs, holidays and leave are not listed. Untick a day {self ? "you" : "they"} were away{self ? " and apply for leave for it instead" : ""}.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {choices.map((d) => (
                <label key={d} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${bulk.days.includes(d) ? "border-brand-500 bg-brand-50 text-brand-700" : "border-slate-300 text-slate-600"}`}>
                  <input type="checkbox" checked={bulk.days.includes(d)} onChange={(e) => setBulk({ ...bulk, days: e.target.checked ? [...bulk.days, d] : bulk.days.filter((x) => x !== d) })} />{dayName(d)}
                </label>
              ))}
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-4">
              <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">{self ? "I was" : "Mark them as"}</span>
                <select value={bulk.s} onChange={(e) => setBulk({ ...bulk, s: e.target.value })} className={inputCls}>
                  {Object.keys(STATUS).filter((k) => !self || k !== "A").map((k) => <option key={k} value={k}>{STATUS[k][0]}</option>)}
                </select></label>
              {self && <>
                <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Worked from (optional)</span><input type="time" value={bulk.tin} onChange={(e) => setBulk({ ...bulk, tin: e.target.value })} className={inputCls} /></label>
                <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Until (optional)</span><input type="time" value={bulk.tout} onChange={(e) => setBulk({ ...bulk, tout: e.target.value })} className={inputCls} /></label>
              </>}
              <label className={`block ${self ? "sm:col-span-4" : "sm:col-span-3"}`}><span className="mb-1.5 block text-xs font-medium text-slate-600">Reason *</span><input value={bulk.why} maxLength={200} onChange={(e) => setBulk({ ...bulk, why: e.target.value })} placeholder={self ? "e.g. no network at the site, forgot to check in" : "e.g. forgot to mark, confirmed by their manager"} className={inputCls} /></label>
            </div>
            <div className="mt-4 flex gap-3">
              <Btn disabled={busy || !bulk.days.length || bulk.why.trim().length < 3} onClick={self ? ask : fillMissed}>{busy ? "Saving..." : self ? `Send request for ${bulk.days.length} day${bulk.days.length === 1 ? "" : "s"}` : `Mark ${bulk.days.length} day${bulk.days.length === 1 ? "" : "s"}`}</Btn>
              <Btn variant="sec" onClick={() => setBulk(null)}>Cancel</Btn>
            </div>
          </div>
        )}
        <div className="grid grid-cols-7 gap-px bg-slate-200 text-xs">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="bg-slate-50 px-2 py-1.5 text-center font-medium text-slate-500">{d}</div>)}
          {Array.from({ length: lead }).map((_, i) => <div key={`b${i}`} className="min-h-[76px] bg-slate-50" />)}
          {Array.from({ length: daysIn }, (_, i) => {
            const d = `${m}-${String(i + 1).padStart(2, "0")}`;
            const a = att.get(d), h = hol.get(d), lv = leaves.find((l) => d >= l.from && d <= l.to);
            const off = (data?.weeklyOff ?? []).includes(dow(d));
            const unmarked = missed.includes(d);
            const can = editable(d);
            return (
              <button key={d} disabled={!can} onClick={() => { setBulk(null); setDay(d); setF({ s: a?.s ?? "P", tin: a?.tin ?? "", tout: a?.tout ?? "", why: "" }); setMsg({ err: "", ok: "" }); }}
                className={`min-h-[76px] bg-white p-1.5 text-left align-top transition ${can ? "hover:bg-brand-50" : "cursor-default"} ${d === today ? "ring-2 ring-inset ring-brand-500" : ""} ${day === d ? "bg-brand-50" : ""}`}>
                <span className={`text-xs ${d === today ? "font-bold text-brand-700" : "text-slate-500"}`}>{i + 1}</span>
                {a && <span className={`mt-1 block rounded px-1 py-0.5 text-[10px] font-medium ring-1 ring-inset ${STATUS[a.s]?.[1]}`}>{STATUS[a.s]?.[0]}{a.by ? " *" : ""}{a.tin ? ` ${a.tin}` : ""}</span>}
                {!a && lv && <span className="mt-1 block rounded bg-indigo-50 px-1 py-0.5 text-[10px] font-medium text-indigo-800 ring-1 ring-inset ring-indigo-200">{lv.c}{lv.st === "pending" ? " (pending)" : ""}</span>}
                {!a && !lv && h && <span className="mt-1 block truncate rounded bg-slate-100 px-1 py-0.5 text-[10px] text-slate-600">{h}</span>}
                {!a && !lv && !h && off && <span className="mt-1 block text-[10px] text-slate-400">Week off</span>}
                {unmarked && (asked.includes(d) ? <span className="mt-1 block rounded bg-amber-50 px-1 py-0.5 text-[10px] font-medium text-amber-800 ring-1 ring-inset ring-amber-200">Asked</span>
                  : <span className="mt-1 block rounded bg-red-50 px-1 py-0.5 text-[10px] font-medium text-red-700 ring-1 ring-inset ring-red-200">Not marked</span>)}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
          <span>Present {counts.P} | Home {counts.WFH} | Site {counts.CS} | Half day {counts.HD}</span>
          <span>* filled by a manager or HR. {mode === "self" ? `You can edit up to ${data?.policy?.attDays ?? 2} day(s) back.` : hr ? "HR can correct any unlocked day." : data?.rights === "mgr" ? `You can mark empty days, today and up to ${data.policy.mgrDays} days back, and change marks you made.` : ""}</span>
        </div>
      </Card>

      {day && (
        <Card title={`${mode === "self" ? "Mark" : "Fill"} ${day}`}>
          <div className="grid gap-4 sm:grid-cols-4">
            <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Status</span>
              <select value={f.s} onChange={(e) => setF({ ...f, s: e.target.value })} className={inputCls}>
                {Object.keys(STATUS).filter((k) => mode === "fill" || k !== "A").map((k) => <option key={k} value={k}>{STATUS[k][0]}</option>)}
              </select></label>
            <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Worked from</span><input type="time" value={f.tin} onChange={(e) => setF({ ...f, tin: e.target.value })} className={inputCls} /></label>
            <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Until</span><input type="time" value={f.tout} onChange={(e) => setF({ ...f, tout: e.target.value })} className={inputCls} /></label>
            {mode === "fill" && <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Reason *</span><input value={f.why} onChange={(e) => setF({ ...f, why: e.target.value })} placeholder="e.g. forgot to mark, on client site" className={inputCls} /></label>}
          </div>
          <div className="mt-4 flex gap-3">
            <Btn disabled={busy} onClick={() => post({ d: day, s: f.s, tin: f.tin || undefined, tout: f.tout || undefined, why: f.why }, "Saved")}>{busy ? "Saving..." : "Save"}</Btn>
            <Btn variant="sec" onClick={() => setDay(null)}>Cancel</Btn>
          </div>
        </Card>
      )}
      {self && <MyAttRequests key={sent} onChanged={reload} />}
    </div>
  );
}

/** The employee's own attendance requests, with who decides and a way to cancel. */
function MyAttRequests({ onChanged }: { onChanged: () => void }) {
  const { data, reload } = useApi<Any>("/api/requests?ty=att");
  const [err, setErr] = useState("");
  const { run, busy } = useSubmit();
  const items: Any[] = data?.items ?? [];
  if (!items.length) return null;
  const cancel = (id: string) => run(async () => { try { setErr(""); await api(`/api/requests/${id}/cancel`, "POST"); reload(); onChanged(); } catch (x) { setErr((x as Error).message); } });
  return (
    <Card flush title="My attendance requests">
      <Msg err={err} />
      {items.map((r) => {
        const d = describe(r);
        return (
          <div key={r._id} className="border-b border-slate-100 px-5 py-4 last:border-0">
            <div className="flex items-start justify-between gap-3">
              <div><p className="text-sm font-medium text-slate-900">{d.title}</p>{d.lines.map((l, i) => <p key={i} className="text-xs text-slate-500">{l}</p>)}</div>
              <div className="flex shrink-0 items-center gap-2"><StatusBadge r={r} />{r.st === "pending" && <button disabled={busy} onClick={() => cancel(r._id)} className="text-xs font-medium text-red-600 hover:text-red-700">Cancel</button>}</div>
            </div>
            <Steps r={r} />
          </div>
        );
      })}
    </Card>
  );
}
