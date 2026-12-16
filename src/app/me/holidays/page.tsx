"use client";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";
import { useMeta, type Any } from "@/components/hooks";
import { fmtDate } from "@/lib/fmt";

export default function Page() {
  const { data: m } = useMeta();
  const today = new Date().toISOString().slice(0, 10);
  const list: Any[] = m?.holidays ?? [];
  return (
    <>
      <PageHeader title="Holiday calendar" subtitle="Company holidays for your branch." />
      <Card flush>
        {list.map((h) => (
          <div key={h.d + h.n} className="flex items-center justify-between border-b border-slate-100 px-5 py-3 last:border-0">
            <div><p className="text-sm font-medium text-slate-900">{h.n}</p><p className="text-xs text-slate-500">{new Date(h.d + "T00:00:00Z").toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}</p></div>
            {h.d >= today ? <Badge tone="blue">{fmtDate(h.d)}</Badge> : <Badge tone="slate">Past</Badge>}
          </div>
        ))}
        {m && !list.length && <Empty title="No holidays added yet" text="HR adds them under Leave and holidays." />}
      </Card>
    </>
  );
}
