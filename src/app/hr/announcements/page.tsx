"use client";
import { FormEvent, useState } from "react";
import { api } from "@/lib/client";
import { Badge, Btn, Card, Check, Empty, Input, Msg, PageHeader, inputCls } from "@/components/ui";
import { useApi, useSubmit, type Any } from "@/components/hooks";
import { fmtDate } from "@/lib/fmt";

export default function Page() {
  const { data, err, reload } = useApi<Any>("/api/announcements");
  const [f, setF] = useState({ t: "", b: "", pin: false });
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const { run, busy } = useSubmit();
  const post = (e: FormEvent) => { e.preventDefault(); return run(async () => { try { await api("/api/announcements", "POST", f); setF({ t: "", b: "", pin: false }); setMsg({ err: "", ok: "Posted. Employees see it on their overview." }); reload(); } catch (x) { setMsg({ err: (x as Error).message, ok: "" }); } }); };
  const del = (id: string) => run(async () => { try { await api(`/api/announcements?id=${id}`, "DELETE"); reload(); } catch (x) { setMsg({ err: (x as Error).message, ok: "" }); } });

  return (
    <>
      <PageHeader title="Announcements" subtitle="Notices shown on every employee's overview page." />
      <Msg err={err || msg.err} ok={msg.ok} />
      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-2" title="New announcement">
          <form onSubmit={post} className="space-y-4">
            <Input label="Title" required value={f.t} onChange={(e) => setF({ ...f, t: e.target.value })} />
            <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Message</span><textarea rows={5} required value={f.b} onChange={(e) => setF({ ...f, b: e.target.value })} className={inputCls} /></label>
            <Check label="Pin to the top" checked={f.pin} onChange={(e) => setF({ ...f, pin: e.target.checked })} />
            <Btn disabled={busy}>Post announcement</Btn>
          </form>
        </Card>
        <Card className="lg:col-span-3" flush title="Posted">
          {(data?.items ?? []).map((a: Any) => (
            <div key={a._id} className="border-b border-slate-100 px-5 py-4 last:border-0">
              <div className="flex items-start justify-between gap-3"><p className="text-sm font-semibold text-slate-900">{a.t} {a.pin && <Badge tone="blue">Pinned</Badge>}</p><button onClick={() => del(a._id)} className="text-xs font-medium text-red-600">Delete</button></div>
              <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">{a.b}</p>
              <p className="mt-2 text-xs text-slate-400">{a.bn}, {fmtDate(String(a.at).slice(0, 10))}</p>
            </div>
          ))}
          {data && !data.items.length && <Empty title="No announcements yet" />}
        </Card>
      </div>
    </>
  );
}
