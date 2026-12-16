"use client";
import Link from "next/link";
import RequestPage from "@/components/RequestPage";
import { Card } from "@/components/ui";
import { useMeta } from "@/components/hooks";

export default function Page() {
  const { data: m } = useMeta();
  if (!m) return <p className="text-sm text-slate-500">Loading...</p>;
  return (
    <RequestPage ty="leave" title="Leave" subtitle="Apply for leave and track approvals. Weekly offs and holidays are not counted."
      fields={[
        { k: "c", label: "Leave type", kind: "select", required: true, options: m.leaveTypes.map((t: { c: string; n: string }) => ({ v: t.c, l: t.n })) },
        { k: "from", label: "From", kind: "date", required: true },
        { k: "to", label: "To (leave empty for one day)", kind: "date" },
        { k: "half", label: "Half day", kind: "select", options: [{ v: "am", l: "First half" }, { v: "pm", l: "Second half" }], show: (f) => !!f.from && (!f.to || f.to === f.from) },
        { k: "why", label: "Reason", kind: "area" },
      ]}
      aside={(d) => (
        <Card title="Balances" subtitle="This calendar year">
          <div className="space-y-3">
            {d.balances.map((b: { c: string; n: string; q: number; used: number; left: number | null }) => (
              <div key={b.c}>
                <div className="flex justify-between text-sm"><span className="font-medium text-slate-800">{b.n}</span><span className="text-slate-500">{b.left === null ? `${b.used} taken` : `${b.left} of ${b.q} left`}</span></div>
                {b.left !== null && <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand-500" style={{ width: `${b.q ? Math.min(100, (b.used / b.q) * 100) : 0}%` }} /></div>}
              </div>
            ))}
          </div>
          <Link href="/me/holidays" className="mt-4 block text-sm font-medium text-brand-600">See the holiday calendar</Link>
        </Card>
      )} />
  );
}
