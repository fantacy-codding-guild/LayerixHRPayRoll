"use client";
import { useState } from "react";
import { api } from "@/lib/client";
import { Avatar, Badge, Btn, Card, Empty, Msg, inputCls } from "./ui";
import { useApi, useSubmit, type Any } from "./hooks";
import { fmtDate } from "@/lib/fmt";
import { addDays } from "@/lib/dates";
import { ATT_LABEL } from "@/lib/consts";

const ON: Record<string, string> = {
  P: "border-accent-700 bg-accent-700 text-white", A: "border-red-600 bg-red-600 text-white", HD: "border-amber-600 bg-amber-600 text-white",
  WFH: "border-sapphire-700 bg-sapphire-700 text-white", CS: "border-plum-700 bg-plum-700 text-white",
};

/** Everyone a manager (or HR) looks after on one day: one press marks a person, pressing it again takes the mark back. */
export default function DaySheet() {
  const [d, setD] = useState("");
  const { data, err, reload } = useApi<Any>(`/api/attendance/day${d ? `?d=${d}` : ""}`);
  const [why, setWhy] = useState("");
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const { run, busy } = useSubmit();
  const rows: Any[] = data?.rows ?? [], day: string = data?.d ?? "";
  // people expected at work with nothing recorded: not on leave (also when it waits for approval), a holiday or a day off
  const empty = rows.filter((r) => r.can && !r.s && !r.leave && !r.off);
  const count = (f: (r: Any) => boolean) => rows.filter(f).length;

  const mark = (marks: { uid: string; s: string }[], done?: string) => run(async () => {
    setMsg({ err: "", ok: "" });
    try {
      const r = await api<{ marked: number; skipped: number }>("/api/attendance/day", "POST", { d: day, marks, why });
      setMsg({ err: r.skipped && !r.marked ? "Nothing was changed: someone else has marked this in the meantime." : "", ok: done && r.marked ? done.replace("#", String(r.marked)) : "" });
    } catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
    reload();
  });

  return (
    <>
      <Msg err={err || msg.err} ok={msg.ok} />
      <Card flush title={day ? `${fmtDate(day)}${day === data.today ? " (today)" : ""}` : "Loading..."} subtitle={data ? `In ${count((r) => !!r.s && r.s !== "A")} | Absent ${count((r) => r.s === "A")} | On leave ${count((r) => r.leave?.st === "approved" && !r.s)} | Not marked ${count((r) => !r.s && !r.leave && !r.off)}` : undefined}>
        {data && <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 py-3">
          <Btn variant="sec" className="!px-3" onClick={() => setD(addDays(day, -1))}>Previous day</Btn>
          <input type="date" aria-label="Day" value={day} max={data.today} onChange={(e) => e.target.value && setD(e.target.value)} className={inputCls + " !w-40"} />
          <Btn variant="sec" className="!px-3" disabled={day >= data.today} onClick={() => setD(addDays(day, 1))}>Next day</Btn>
        </div>}
        {data?.locked && <p className="border-b border-amber-200 bg-amber-50 px-5 py-2 text-xs text-amber-800">Payroll for this month is locked, so attendance can no longer be changed.</p>}
        {data && !data.locked && rows.length > 0 && !rows.some((r) => r.can) && !data.hr && addDays(day, data.mgrDays) < data.today && (
          <p className="border-b border-amber-200 bg-amber-50 px-5 py-2 text-xs text-amber-800">You can mark the last {data.mgrDays} days. For older days, the person sends you a request from their Attendance page, or HR marks them.</p>
        )}
        {rows.some((r) => r.can) && (
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-3">
            <input value={why} maxLength={200} onChange={(e) => setWhy(e.target.value)} placeholder="Note (optional), e.g. seen at the site" className={inputCls + " !w-72"} />
            {empty.length > 0 && <Btn disabled={busy} onClick={() => mark(empty.map((r) => ({ uid: r.id, s: "P" })), "# marked present.")}>Mark the {empty.length} not marked as present</Btn>}
          </div>
        )}
        <ul className="divide-y divide-slate-100">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
              <Avatar name={r.name} />
              <div className="min-w-40 flex-1">
                <p className="text-sm font-medium text-slate-900">{r.name}</p>
                <p className="text-xs text-slate-500">{[r.eid, r.desig || r.dept].filter(Boolean).join(" | ")}</p>
              </div>
              {r.off && !r.s && <Badge tone="slate">{r.off}</Badge>}
              {r.leave && <Badge tone={r.leave.st === "approved" ? "blue" : "amber"}>{r.leave.half ? "Half-day leave" : "Leave"}{r.leave.st === "pending" ? ", waiting for approval" : ""}</Badge>}
              {r.can ? (
                <div className="flex flex-wrap gap-1.5" role="group" aria-label={`Attendance of ${r.name}`}>
                  {["P", "A", "HD", "WFH", "CS"].map((k) => (
                    <button key={k} type="button" disabled={busy} aria-pressed={r.s === k} onClick={() => mark([{ uid: r.id, s: r.s === k ? "" : k }])}
                      className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-60 ${r.s === k ? ON[k] : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>{ATT_LABEL[k]}</button>
                  ))}
                </div>
              ) : r.s ? (
                <span className="text-right text-xs text-slate-500"><b className="font-medium text-slate-900">{ATT_LABEL[r.s]}</b>{r.tin ? ` ${r.tin}${r.tout ? ` to ${r.tout}` : ""}` : ""}<br />{r.own ? "marked by themselves" : `marked by ${r.bn ?? "HR"}`}</span>
              ) : !r.leave && !r.off && <span className="text-xs text-slate-500">Not marked</span>}
            </li>
          ))}
        </ul>
        {data && !rows.length && <Empty title="Nobody to show" text="People who report to you, or belong to the unit you head, appear here." />}
        {rows.length > 0 && <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">Press the same button again to take a mark back. A person you mark can&apos;t change that day themselves. An absent day is loss of pay unless leave is approved for it.</p>}
      </Card>
    </>
  );
}
