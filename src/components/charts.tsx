import { short } from "@/lib/fmt";

export function TrendChart({ data, aLabel = "Gross", bLabel = "Net pay" }: { data: { label: string; a: number; b: number }[]; aLabel?: string; bLabel?: string }) {
  const max = Math.max(1, ...data.map((d) => Math.max(d.a, d.b)));
  return (
    <div>
      <div className="flex h-44 items-end gap-2 border-b border-slate-200 px-1">
        {data.map((d) => (
          <div key={d.label} className="flex h-full flex-1 items-end justify-center gap-1" title={`${d.label}: ${aLabel} ${short(d.a)}, ${bLabel} ${short(d.b)}`}>
            <div className="w-full max-w-7 rounded-t bg-brand-600" style={{ height: `${Math.max(2, (d.a / max) * 100)}%` }} />
            <div className="w-full max-w-7 rounded-t bg-accent-500" style={{ height: `${Math.max(2, (d.b / max) * 100)}%` }} />
          </div>
        ))}
      </div>
      <div className="mt-2 flex gap-2 px-1">
        {data.map((d) => (
          <div key={d.label} className="flex-1 text-center">
            <p className="text-xs font-medium text-slate-700">{d.label}</p>
            <p className="text-[11px] text-slate-400">{short(d.a)}</p>
          </div>
        ))}
      </div>
      <div className="mt-3 flex gap-4 text-xs text-slate-500">
        <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm bg-brand-600" />{aLabel}</span>
        <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm bg-accent-500" />{bLabel}</span>
      </div>
    </div>
  );
}

export function StackBar({ parts }: { parts: { value: number; cls: string; label: string }[] }) {
  const total = parts.reduce((s, p) => s + p.value, 0) || 1;
  return (
    <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
      {parts.map((p) => p.value > 0 && <div key={p.label} className={p.cls} style={{ width: `${(p.value / total) * 100}%` }} title={`${p.label}: ${p.value}`} />)}
    </div>
  );
}

export function Progress({ value, total, cls = "bg-brand-600" }: { value: number; total: number; cls?: string }) {
  const pct = total ? Math.round((value / total) * 100) : 0;
  return (
    <div className="flex items-center gap-3">
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${cls}`} style={{ width: `${pct}%` }} /></div>
      <span className="w-16 text-right text-xs text-slate-500">{value} / {total}</span>
    </div>
  );
}
