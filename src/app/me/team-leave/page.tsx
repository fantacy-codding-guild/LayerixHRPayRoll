"use client";
import { useState } from "react";
import ApprovalsInbox from "@/components/ApprovalsInbox";
import { StatusBadge } from "@/components/RequestPage";
import { Btn, Card, Empty, Msg, PageHeader } from "@/components/ui";
import { useApi, type Any } from "@/components/hooks";
import { fmtDate } from "@/lib/fmt";

// A manager's leave page: decide what is waiting, see what each person has left, and every leave of the year
export default function Page() {
  const [y, setY] = useState("");
  const { data: d, err, reload } = useApi<Any>(`/api/team/leave${y ? `?y=${y}` : ""}`);
  const [who, setWho] = useState("");
  const items: Any[] = (d?.items ?? []).filter((x: Any) => !who || x.uid === who);
  return (
    <>
      <PageHeader title="Team leave" subtitle="Approve or reject leave, and see who has how much left."
        actions={d && <><Btn variant="sec" onClick={() => setY(String(Number(d.y) - 1))}>{Number(d.y) - 1}</Btn><Btn variant="sec" onClick={() => setY(String(Number(d.y) + 1))}>{Number(d.y) + 1}</Btn></>} />
      <Msg err={err} />
      <ApprovalsInbox hr={false} only="leave" onDecided={reload} />
      {d && (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <Card flush title={`Leave left in ${d.y}`} subtitle="Days left, with days taken or asked for in brackets. Click a person to see only their leave.">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500"><tr><th className="px-5 py-3">Employee</th>{d.types.map((t: Any) => <th key={t.c} className="px-3 text-right" title={t.n}>{t.c}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {d.people.map((p: Any) => (
                    <tr key={p.id} onClick={() => setWho(who === p.id ? "" : p.id)} className={`cursor-pointer hover:bg-slate-50 ${who === p.id ? "bg-brand-50/50" : ""}`}>
                      <td className="px-5 py-3"><p className="font-medium text-slate-900">{p.name}</p><p className="text-xs text-slate-500">{[p.eid, p.dept].filter(Boolean).join(" | ")}</p></td>
                      {p.bal.map((b: Any) => <td key={b.c} className="px-3 text-right">{b.left === null ? b.used : <><b className="font-medium text-slate-900">{b.left}</b> <span className="text-slate-500">({b.used})</span></>}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
              {!d.people.length && <Empty title="Nobody in your team yet" text="HR adds people to your team, department or branch." />}
            </div>
          </Card>
          <Card flush title={who ? `Leave of ${d.people.find((p: Any) => p.id === who)?.name}` : `All leave in ${d.y}`} right={who && <button onClick={() => setWho("")} className="text-sm font-medium text-brand-600">Show everyone</button>}>
            <ul className="max-h-[32rem] divide-y divide-slate-100 overflow-y-auto">
              {items.map((x) => (
                <li key={x.id} className="flex items-start justify-between gap-3 px-5 py-3">
                  <div><p className="text-sm font-medium text-slate-900">{x.name}</p><p className="text-xs text-slate-500">{x.c}: {fmtDate(x.from)}{x.to !== x.from ? ` to ${fmtDate(x.to)}` : x.half ? ", half day" : ""} ({x.days} day{x.days === 1 ? "" : "s"}){x.why ? `. ${x.why}` : ""}</p>
                    {x.by && <p className="text-xs text-slate-500">Decided by {x.by}{x.note ? `: ${x.note}` : ""}</p>}</div>
                  <StatusBadge r={x} />
                </li>
              ))}
            </ul>
            {!items.length && <Empty title="No leave in this year" />}
          </Card>
        </div>
      )}
    </>
  );
}
