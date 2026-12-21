"use client";
import Link from "next/link";
import { useMemo } from "react";
import { Avatar, Badge, Card, Empty, Msg, PageHeader, Stat, btnCls } from "@/components/ui";
import { TrendChart } from "@/components/charts";
import { Icon } from "@/components/icons";
import { fmtDate, fyLabel, fyStart, inr, monthName, shortMonth } from "@/lib/fmt";
import { useMe, type Any } from "@/lib/useMe";
import { useApi } from "@/components/hooks";

export default function Overview() {
  const { d, err } = useMe();
  const { data: ann } = useApi<Any>("/api/announcements");
  const slips: Any[] = d?.slips ?? [];
  const latest = slips[0];
  const ytd = useMemo(() => {
    if (!latest) return { net: 0, gross: 0 };
    const fy = slips.filter((s) => s.m >= fyStart(latest.m) && s.m <= latest.m);
    return { net: fy.reduce((a, s) => a + (s.net || 0), 0), gross: fy.reduce((a, s) => a + (s.gross || 0), 0) };
  }, [slips, latest]);

  if (!d) return err ? <Msg err={err} /> : <p className="text-sm text-slate-500">Loading...</p>;
  const u = d.user;
  const trend = slips.slice(0, 6).reverse().map((s) => ({ label: shortMonth(s.m), a: s.gross, b: s.net }));

  return (
    <>
      <PageHeader title={`Welcome, ${String(u.name).split(" ")[0]}`} subtitle={`${d.company?.name ?? ""}${latest ? ` - latest payslip ${monthName(latest.m)}` : ""}`}
        actions={latest && <a href={`/api/slips/${latest._id}/pdf`} className={btnCls("pri")}><Icon name="download" className="h-4 w-4" />Download latest payslip</a>} />

      {(ann?.items ?? []).length > 0 && (
        <Card title="Announcements" className="mb-6">
          <div className="space-y-4">
            {ann.items.slice(0, 3).map((a: Any) => (
              <div key={a._id}><p className="text-sm font-semibold text-slate-900">{a.t} {a.pin && <Badge tone="blue">Pinned</Badge>}</p><p className="mt-0.5 whitespace-pre-wrap text-sm text-slate-600">{a.b}</p><p className="mt-1 text-xs text-slate-400">{fmtDate(String(a.at).slice(0, 10))}</p></div>
            ))}
          </div>
        </Card>
      )}

      {latest ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Stat tone="accent" label="Take-home" value={inr(latest.net)} sub={monthName(latest.m)} />
            <Stat label="Gross salary" value={inr(latest.gross)} sub={`Payable days ${latest.pd} of ${latest.wd}`} />
            <Stat tone="amber" label="PF (your share)" value={inr(latest.pfE)} sub={`Employer contributes ${inr(latest.pfR)}`} />
            <Stat tone="slate" label={`Take-home, ${fyLabel(latest.m)}`} value={inr(ytd.net)} sub={`Gross ${inr(ytd.gross)}`} />
          </div>

          <div className="mt-6 grid gap-6 lg:grid-cols-3">
            <Card className="lg:col-span-2" title="Earnings trend" subtitle="Gross and take-home, last 6 months">
              <TrendChart data={trend} aLabel="Gross" bLabel="Take-home" />
            </Card>
            <Card title="This month's status" subtitle={monthName(latest.m)}>
              <div className="space-y-4">
                <div className="rounded-lg border border-slate-200 p-4">
                  <div className="flex items-center justify-between"><p className="text-sm font-medium text-slate-900">Salary</p><Badge tone={latest.paid ? "green" : "amber"}>{latest.paid ? "Credited" : "Scheduled"}</Badge></div>
                  <p className="mt-1 text-sm text-slate-500">{latest.paid ? "Credited on" : "Expected on"} {fmtDate(latest.payDate)}</p>
                </div>
                <div className="rounded-lg border border-slate-200 p-4">
                  <div className="flex items-center justify-between"><p className="text-sm font-medium text-slate-900">Provident fund</p><Badge tone={latest.pfDone ? "green" : "amber"}>{latest.pfDone ? "Deposited" : "Due"}</Badge></div>
                  <p className="mt-1 text-sm text-slate-500">{latest.pfDone ? "Deposited on" : "Due on"} {fmtDate(latest.pfDate)}</p>
                </div>
              </div>
            </Card>
          </div>
        </>
      ) : (
        <Card><Empty title="No payslips yet" text="Your payslips appear here as soon as HR publishes them." /></Card>
      )}

      <MyPayments />

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2" flush title="Recent payslips" right={<Link href="/me/payslips" className="text-sm font-medium text-brand-600 hover:text-brand-700">View all</Link>}>
          {slips.slice(0, 3).map((s) => (
            <div key={s._id} className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3 last:border-0">
              <div><p className="text-sm font-medium text-slate-900">{monthName(s.m)}</p><p className="text-xs text-slate-500">Take-home {inr(s.net)}</p></div>
              <a href={`/api/slips/${s._id}/pdf`} className={btnCls("sec", "!py-1.5")}><Icon name="download" className="h-4 w-4" />PDF</a>
            </div>
          ))}
          {!slips.length && <Empty title="Nothing to show yet" />}
        </Card>
        <Card title="My details">
          <div className="flex items-center gap-3">
            <Avatar name={u.name} src={u.photo} size="h-12 w-12 text-sm" />
            <div className="min-w-0"><p className="truncate text-sm font-semibold text-slate-900">{u.name}</p><p className="truncate text-xs text-slate-500">{[u.desig, u.dept].filter(Boolean).join(", ") || u.email}</p></div>
          </div>
          <dl className="mt-4 space-y-2 text-sm">
            <div className="flex justify-between"><dt className="text-slate-500">Employee ID</dt><dd className="font-medium">{u.eid || "-"}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Joined</dt><dd className="font-medium">{u.doj ? fmtDate(u.doj) : "-"}</dd></div>
          </dl>
          <Link href="/me/profile" className="mt-4 block text-sm font-medium text-brand-600 hover:text-brand-700">See full profile</Link>
        </Card>
      </div>
    </>
  );
}

/** Salary and claims are paid separately: two boxes, each with paid and pending, so nothing looks (or is) paid twice. */
function MyPayments() {
  const { data } = useApi<Any>("/api/payables/mine");
  if (!data || !data.recent.length) return null;
  const box = (title: string, sp: { pending: number; paid: number }, tone: string) => (
    <div className="rounded-lg border border-slate-200 p-4">
      <p className={`font-serif text-sm font-semibold ${tone}`}>{title}</p>
      <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
        <div><dt className="text-xs text-slate-500">Paid</dt><dd className="font-semibold tabular-nums text-accent-700">{inr(sp.paid)}</dd></div>
        <div><dt className="text-xs text-slate-500">Pending</dt><dd className="font-semibold tabular-nums text-gold-700">{inr(sp.pending)}</dd></div>
      </dl>
    </div>
  );
  return (
    <Card className="mt-6" title="My payments" subtitle="Claims and reimbursements are paid separately from salary, never added to your payslip.">
      <div className="grid gap-4 sm:grid-cols-2">
        {box("Salary", data.split.salary, "text-brand-800")}
        {box("Claims, reimbursements and loans", data.split.claims, "text-plum-700")}
      </div>
      <ul className="mt-4 divide-y divide-slate-100 text-sm">
        {data.recent.slice(0, 6).map((r: Any) => (
          <li key={r.id} className="flex items-center gap-3 py-2">
            <span className="flex-1 text-slate-700">{r.label}</span>
            <Badge tone={r.status === "paid" ? "green" : r.status === "held" ? "amber" : "slate"}>{r.status === "paid" ? `Paid ${fmtDate(r.paidOn)}` : r.status === "held" ? "On hold" : "Pending"}</Badge>
            <span className="w-24 text-right font-medium tabular-nums">{inr(r.amount)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
