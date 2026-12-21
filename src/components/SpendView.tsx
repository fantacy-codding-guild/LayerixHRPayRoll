"use client";
import { useMemo, useState } from "react";
import { Badge, Card, Empty, Input, Msg, Stat } from "./ui";
import { useApi, type Any } from "./hooks";
import { fmtDate, inr } from "@/lib/fmt";
import { todayIST } from "@/lib/dates";

/** Team spend (R5): by person and category for a month range, limited on the server to the people the viewer covers. */
export default function SpendView() {
  const [now] = useState(() => todayIST().slice(0, 7));
  const [from, setFrom] = useState(now), [to, setTo] = useState(now);
  const [who, setWho] = useState<string | null>(null);
  const { data, err } = useApi<Any>(`/api/expenses/spend?from=${from}&to=${to}`, []);
  const { data: lines } = useApi<Any>(who ? `/api/expenses/spend/${who}?from=${from}&to=${to}` : null, []);
  const rows: Any[] = useMemo(() => data?.rows ?? [], [data]);
  const cats = useMemo(() => [...new Set(rows.map((r) => r.cat))].sort(), [rows]);
  const people = useMemo(() => {
    const m = new Map<string, Any>();
    for (const r of rows) {
      const p = m.get(r.uid) ?? { uid: r.uid, name: r.name, eid: r.eid, branch: r.branch, dept: r.dept, claimed: 0, approved: 0, pending: 0, flagged: 0, byCat: {} as Record<string, number> };
      p.claimed += r.claimed; p.approved += r.approved; p.pending += r.pending; p.flagged += r.flagged; p.byCat[r.cat] = (p.byCat[r.cat] ?? 0) + r.claimed;
      m.set(r.uid, p);
    }
    return [...m.values()].sort((a, b) => b.claimed - a.claimed);
  }, [rows]);
  const sum = (k: string) => people.reduce((a, p) => a + p[k], 0);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="w-40"><Input label="From month" type="month" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></div>
        <div className="w-40"><Input label="To month" type="month" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></div>
      </div>
      <Msg err={err} />
      <div className="mb-6 grid gap-4 sm:grid-cols-4">
        <Stat label="Claimed" value={inr(sum("claimed"))} />
        <Stat label="Approved" value={inr(sum("approved"))} tone="accent" />
        <Stat label="Waiting for approval" value={inr(sum("pending"))} tone="gold" />
        <Stat label="Flagged lines" value={sum("flagged")} tone="plum" />
      </div>
      <Card flush title={`By person (${people.length})`} subtitle="Click a person for their lines and receipts.">
        {people.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500">
                <tr><th className="px-5 py-3">Person</th>{cats.map((c) => <th key={c} className="px-3 text-right">{c}</th>)}<th className="px-3 text-right">Claimed</th><th className="px-5 text-right">Approved</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {people.map((p) => (
                  <tr key={p.uid} onClick={() => setWho(who === p.uid ? null : p.uid)} className={`cursor-pointer hover:bg-slate-50 ${who === p.uid ? "bg-brand-50" : ""}`}>
                    <td className="px-5 py-3"><p className="font-medium text-slate-900">{p.name} {p.flagged > 0 && <Badge tone="amber">{p.flagged} flagged</Badge>}</p><p className="text-xs text-slate-500">{[p.eid, p.branch, p.dept].filter(Boolean).join(" · ")}</p></td>
                    {cats.map((c) => <td key={c} className="px-3 text-right">{p.byCat[c] ? inr(p.byCat[c]) : "-"}</td>)}
                    <td className="px-3 text-right font-medium">{inr(p.claimed)}</td><td className="px-5 text-right text-emerald-700">{inr(p.approved)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty title="No claims in this period" text="Only people you manage are shown." />}
      </Card>
      {who && (
        <Card className="mt-6" flush title={`Lines: ${people.find((p) => p.uid === who)?.name ?? ""}`}>
          {lines?.lines?.length ? (
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500"><tr><th className="px-5 py-2">Date</th><th>Category</th><th>Details</th><th>Claim</th><th className="text-right">Claimed</th><th className="px-5 text-right">Approved</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {lines.lines.map((l: Any) => (
                  <tr key={`${l.reqId}-${l.id}`}>
                    <td className="px-5 py-2">{fmtDate(l.date)}</td><td>{l.catName}</td>
                    <td>{l.km ? `${l.km} km ` : ""}{l.from && `${l.from} → ${l.to} `}{l.item}{(l.flags ?? []).length > 0 && <span className="ml-1 text-amber-700">⚑ {l.flags.length}</span>} {(l.receipts ?? []).map((f: Any) => <a key={f.id} href={`/api/expenses/receipts/${f.id}`} target="_blank" rel="noreferrer" className="text-sapphire-600 underline">receipt</a>)}</td>
                    <td><Badge tone={l.reqSt === "approved" || l.reqSt === "paid" ? "green" : l.reqSt === "rejected" ? "red" : "amber"}>{l.reqSt}</Badge></td>
                    <td className="text-right">{inr(l.amount)}</td><td className="px-5 text-right">{l.apSt === "rejected" ? "-" : inr(l.apAmt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <Empty title="No lines" />}
        </Card>
      )}
    </>
  );
}
