"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { Badge, Card, Empty, Msg, PageHeader } from "@/components/ui";

type Row = { _id: string; at: string; email?: string; act: string; cname?: string; note?: string; ip?: string };
const TONE: Record<string, "red" | "amber" | "green" | "slate"> = { purge: "red", suspend: "amber", resume: "green" };

export default function PlatformAuditPage() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api<{ rows: Row[] }>("/api/platform/audit").then((r) => setRows(r.rows)).catch((e) => setErr(e.message)); }, []);
  return (
    <>
      <PageHeader title="Operator log" subtitle="Everything platform operators looked at or did, newest first. It is never deleted, even with a company." />
      <Msg err={err} />
      <Card flush>
        {rows && !rows.length ? <Empty title="Nothing yet" /> : (
          <ul className="divide-y divide-slate-100">
            {(rows ?? []).map((r) => (
              <li key={r._id} className="flex flex-wrap items-start gap-x-4 gap-y-1 px-4 py-3 text-sm">
                <span className="w-40 shrink-0 tabular-nums text-slate-500">{new Date(r.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</span>
                <Badge tone={TONE[r.act] ?? "slate"}>{r.act}</Badge>
                <span className="min-w-0 flex-1"><span className="font-medium text-slate-900">{r.cname ?? ""}</span>{r.note ? <span className="text-slate-600">{r.cname ? " · " : ""}{r.note}</span> : null}</span>
                <span className="text-xs text-slate-500">{r.email}{r.ip ? ` · ${r.ip}` : ""}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
