"use client";
import { useMemo, useState } from "react";
import { Avatar, Card, Empty, Msg, PageHeader, inputCls } from "./ui";
import { useApi, type Any } from "./hooks";

type P = { id: string; name: string; eid?: string; desig?: string; dept?: string; branch?: string; email: string; mgr: string | null };

function Node({ p, kids, depth }: { p: P; kids: Map<string, P[]>; depth: number }) {
  const c = kids.get(p.id) ?? [];
  return (
    <li className="relative">
      <div className="mb-2 inline-flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 shadow-sm">
        <Avatar name={p.name} /><div><p className="text-sm font-medium text-slate-900">{p.name}</p><p className="text-xs text-slate-500">{[p.desig, p.dept].filter(Boolean).join(", ")}</p></div>
      </div>
      {c.length > 0 && depth < 12 && <ul className="ml-5 space-y-0 border-l-2 border-slate-200 pl-5">{c.map((k) => <Node key={k.id} p={k} kids={kids} depth={depth + 1} />)}</ul>}
    </li>
  );
}

export default function DirectoryView() {
  const { data, err } = useApi<Any>("/api/directory");
  const [view, setView] = useState<"list" | "chart">("list");
  const [q, setQ] = useState("");
  const items: P[] = useMemo(() => data?.items ?? [], [data]);
  const { roots, kids } = useMemo(() => {
    const ids = new Set(items.map((i) => i.id));
    const kids = new Map<string, P[]>();
    const roots: P[] = [];
    for (const p of items) { if (p.mgr && ids.has(p.mgr)) (kids.get(p.mgr) ?? kids.set(p.mgr, []).get(p.mgr)!).push(p); else roots.push(p); }
    return { roots, kids };
  }, [items]);
  const s = q.trim().toLowerCase();
  const rows = items.filter((p) => !s || [p.name, p.eid, p.desig, p.dept, p.branch, p.email].some((v) => String(v ?? "").toLowerCase().includes(s)));

  return (
    <>
      <PageHeader title="Directory" subtitle="Work contact details and reporting lines." actions={
        <div className="flex gap-1 rounded-lg bg-slate-100 p-1">
          {(["list", "chart"] as const).map((v) => <button key={v} onClick={() => setView(v)} className={`rounded-md px-3 py-1.5 text-sm font-medium ${view === v ? "bg-white shadow-sm" : "text-slate-500"}`}>{v === "list" ? "List" : "Org chart"}</button>)}
        </div>} />
      <Msg err={err} />
      {view === "list" ? (
        <Card flush>
          <div className="border-b border-slate-100 px-5 py-3"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, role, department or branch" className={inputCls + " max-w-sm"} /></div>
          <div className="grid gap-px bg-slate-100 sm:grid-cols-2 xl:grid-cols-3">
            {rows.map((p) => (
              <div key={p.id} className="flex items-center gap-3 bg-white px-5 py-4">
                <Avatar name={p.name} size="h-11 w-11 text-sm" />
                <div className="min-w-0"><p className="truncate text-sm font-medium text-slate-900">{p.name}</p><p className="truncate text-xs text-slate-500">{[p.desig, p.dept].filter(Boolean).join(", ") || "-"}</p><a href={`mailto:${p.email}`} className="truncate text-xs text-brand-600">{p.email}</a>{p.branch && <p className="text-xs text-slate-400">{p.branch}</p>}</div>
              </div>
            ))}
          </div>
          {data && !rows.length && <Empty title="No matches" />}
        </Card>
      ) : (
        <Card title="Org chart" subtitle="Built from each person's Reports to setting">
          <ul className="space-y-2">{roots.map((p) => <Node key={p.id} p={p} kids={kids} depth={0} />)}</ul>
          {data && !items.length && <Empty title="No employees yet" />}
        </Card>
      )}
    </>
  );
}
