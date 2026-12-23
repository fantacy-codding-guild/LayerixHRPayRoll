"use client";
import Link from "next/link";
import { Avatar, Card, Empty, Msg, PageHeader, Stat, btnCls } from "@/components/ui";
import { Progress } from "@/components/charts";
import { useApi, type Any } from "@/components/hooks";
import { fmtDate } from "@/lib/fmt";

// A manager's home: who is in, who is away, what is waiting. The rest of "My team" is on the menu.
export default function Page() {
  const { data: d, err } = useApi<Any>("/api/team");
  if (!d) return err ? <Msg err={err} /> : <p className="text-sm text-slate-500">Loading…</p>;
  return (
    <>
      <PageHeader title="Team overview" subtitle={`${fmtDate(d.today)}${d.off ? ", a weekly off" : ""}`}
        actions={<><Link href="/me/team-leave" className={btnCls("sec")}>Team leave</Link><Link href="/me/team" className={btnCls("pri")}>Mark attendance</Link></>} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="People you look after" value={d.people} sub={d.invited ? `${d.invited} haven't signed in yet` : undefined} />
        <Stat tone="accent" label="In today" value={d.present} sub={d.people ? `of ${d.people}` : undefined} />
        <Stat tone="slate" label="On leave today" value={d.away} />
        <Link href="/me/approvals" className="block rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><Stat tone="amber" label="Waiting for you" value={d.waiting} sub={d.waiting ? "Open approvals" : "Nothing to approve"} /></Link>
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card flush title="Not marked today" subtitle="No attendance yet, and not on leave" className="lg:col-span-1" right={d.unmarked.length > 0 && <Link href="/me/team" className="whitespace-nowrap text-sm font-medium text-brand-600 hover:text-brand-700">Mark them</Link>}>
          {d.unmarked.length ? (
            <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto">
              {d.unmarked.map((p: Any) => <li key={p.id} className="flex items-center gap-3 px-5 py-3"><Avatar name={p.name} /><div><p className="text-sm font-medium text-slate-900">{p.name}</p><p className="text-xs text-slate-500">{[p.eid, p.desig].filter(Boolean).join(", ")}</p></div></li>)}
            </ul>
          ) : <Empty title={d.people ? "Everyone is accounted for" : "Nobody in your team yet"} text={d.people ? undefined : "HR adds people to your team, department or branch."} />}
        </Card>
        <Card flush title="Leave in the next 7 days">
          {d.leave.length ? (
            <ul className="divide-y divide-slate-100">
              {d.leave.map((l: Any, i: number) => <li key={i} className="px-5 py-3"><p className="text-sm font-medium text-slate-900">{l.name}</p><p className="text-xs text-slate-500">{fmtDate(l.from)}{l.to !== l.from ? ` to ${fmtDate(l.to)}` : ""}{l.half ? ", half day" : ""}</p></li>)}
            </ul>
          ) : <Empty title="No approved leave" />}
        </Card>
        <Card title="Today, by department" subtitle="People in / people in the department">
          {d.units.length ? <div className="space-y-4">{d.units.slice(0, 12).map((x: Any) => <div key={x.name}><p className="mb-1.5 text-xs font-medium text-slate-600">{x.name}</p><Progress value={x.present} total={x.people} cls="bg-accent-500" /></div>)}</div> : <Empty title="Nothing to show" />}
        </Card>
      </div>
    </>
  );
}
