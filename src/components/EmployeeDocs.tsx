"use client";
import Link from "next/link";
import { DragEvent, useRef, useState } from "react";
import { api } from "@/lib/client";
import { fmtDate } from "@/lib/fmt";
import { Badge, Btn, Card, Check, Empty, Input, Msg, PageHeader, inputCls } from "./ui";
import { Icon } from "./icons";
import { useApi, useSubmit, type Any } from "./hooks";

// One employee's document folder: checklist, upload (drag and drop), verify / reject, remove.
// Used by HR (employee page, Documents), Finance (view) and the employee themself (My documents).

const STORE: Record<string, string> = { layerix: "Layerix storage", m365: "your SharePoint site", webdav: "your NAS", s3: "your S3 bucket" };
const size = (b = 0) => (b > 1024 ** 2 ? `${(b / 1024 ** 2).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`);
const ST: Record<string, { tone: "green" | "gold" | "red" | "slate"; l: string }> = {
  verified: { tone: "green", l: "Verified" }, submitted: { tone: "gold", l: "Waiting for HR" }, rejected: { tone: "red", l: "Rejected" }, missing: { tone: "slate", l: "Missing" },
};

export default function EmployeeDocs({ uid, header = true, back }: { uid?: string; header?: boolean; back?: string }) {
  const { data, err, reload } = useApi<Any>(`/api/documents${uid ? `?uid=${uid}` : ""}`, [uid]);
  const [form, setForm] = useState<Any>({ cat: "", title: "", expires: "", note: "", empSees: true });
  const [file, setFile] = useState<File | null>(null);
  const [over, setOver] = useState(false);
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const { run, busy } = useSubmit();
  const pick = useRef<HTMLInputElement>(null);

  if (!data) return <>{header && <PageHeader title={uid ? "Documents" : "My documents"} />}<Msg err={err} /></>;
  const uploadable = data.cats.filter((c: Any) => c.canUpload);
  const cat = data.cats.find((c: Any) => c.k === form.cat);

  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f) setFile(f); };
  const upload = () => run(async () => {
    setMsg({ err: "", ok: "" });
    if (!file || !form.cat) return setMsg({ err: "Choose the kind of document and a file.", ok: "" });
    const fd = new FormData();
    fd.append("file", file); fd.append("cat", form.cat);
    if (uid) fd.append("uid", uid);
    for (const k of ["title", "expires", "note"]) if (form[k]) fd.append(k, form[k]);
    if (data.canEdit && !data.self) fd.append("empSees", form.empSees ? "1" : "0");
    const r = await fetch("/api/documents", { method: "POST", body: fd });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return setMsg({ err: j.error || "Upload failed", ok: "" });
    setMsg({ err: "", ok: j.st === "submitted" ? "Uploaded. HR will check it and mark it verified." : "Uploaded and filed." });
    setFile(null); setForm({ ...form, title: "", expires: "", note: "" }); reload();
  });
  const review = (d: Any, ok: boolean) => run(async () => {
    const why = ok ? undefined : window.prompt("Why is it rejected? The employee will see this.") ?? "";
    if (!ok && !why) return;
    try { await api(`/api/documents/${d._id}`, "PUT", { ok, why }); reload(); } catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });
  const remove = (d: Any) => run(async () => {
    const why = window.prompt(`Remove "${d.title}"? It is kept on record. Reason:`);
    if (!why) return;
    try { await api(`/api/documents/${d._id}`, "DELETE", { why }); reload(); } catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });

  const missing = data.checklist.filter((c: Any) => c.st === "missing").length;
  const groups = data.cats.map((c: Any) => ({ c, items: data.items.filter((d: Any) => d.cat === c.k) })).filter((g: Any) => g.items.length);

  return (
    <>
      {header && (
        <PageHeader title={uid ? `Documents: ${data.emp.name}` : "My documents"}
          subtitle={uid ? [data.emp.eid, data.emp.desig, data.emp.dept, data.emp.branch].filter(Boolean).join(" · ") : "Your ID proofs, certificates and letters. Upload what HR asks for; HR checks each one."}
          actions={back && <Link href={back} className="text-sm font-medium text-brand-700 hover:underline">Back</Link>} />
      )}
      <Msg err={msg.err} ok={msg.ok} />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Checklist" subtitle={missing ? `${missing} of ${data.checklist.length} still missing` : "Everything needed is here"}>
          <div className="mb-3 h-2 overflow-hidden rounded-full bg-slate-100">
            <div className="h-full rounded-full bg-accent-500 transition-all duration-500" style={{ width: `${Math.round(((data.checklist.length - missing) / Math.max(1, data.checklist.length)) * 100)}%` }} />
          </div>
          <ul className="space-y-2">
            {data.checklist.map((c: Any) => (
              <li key={c.k} className="flex items-center gap-2 text-sm">
                <span className={`flex h-5 w-5 items-center justify-center rounded-full ${c.st === "verified" ? "bg-accent-100 text-accent-700" : c.st === "submitted" ? "bg-gold-100 text-gold-700" : "bg-slate-100 text-slate-400"}`}>
                  {c.st === "missing" ? <span className="h-1.5 w-1.5 rounded-full bg-current" /> : <Icon name="check" className="h-3 w-3" />}
                </span>
                <span className="flex-1 text-slate-700">{c.n}</span>
                <Badge tone={ST[c.st].tone}>{ST[c.st].l}</Badge>
              </li>
            ))}
          </ul>
          {data.expiring.length > 0 && (
            <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
              <p className="font-semibold">Expiring within 60 days</p>
              {data.expiring.map((x: Any) => <p key={x._id}>{x.title}: {fmtDate(x.expires)}</p>)}
            </div>
          )}
          {data.store && <p className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500">Files are saved in {STORE[data.store] ?? data.store}, in the folder <span className="font-mono">employees/{data.emp.eid || "…"}/</span>.</p>}
        </Card>

        {uploadable.length > 0 && (
          <Card className="lg:col-span-2" title={data.self ? "Upload a document" : "Add a document"} subtitle={data.self ? "PDF or a clear photo, up to 10 MB. HR checks it before it counts." : "PDF or photo, up to 10 MB. Documents you add count as verified."}>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">What is it?</span>
                <select className={inputCls} value={form.cat} onChange={(e) => setForm({ ...form, cat: e.target.value })}>
                  <option value="">Choose…</option>
                  {uploadable.map((c: Any) => <option key={c.k} value={c.k}>{c.n}{c.confidential ? " (confidential)" : ""}</option>)}
                </select>
                {cat?.hint && <span className="mt-1 block text-xs text-amber-700">{cat.hint}</span>}
              </label>
              <Input label="Title (optional)" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder={cat?.n ?? "e.g. B.Tech degree"} maxLength={80} />
              {cat?.expires && <Input label="Expires on" type="date" value={form.expires} onChange={(e) => setForm({ ...form, expires: e.target.value })} hint="We remind you 60 days before." />}
              <Input label="Note (optional)" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} maxLength={200} />
            </div>
            <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop} onClick={() => pick.current?.click()}
              className={`mt-4 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-7 text-center transition ${over ? "border-brand-500 bg-brand-50" : file ? "border-accent-400 bg-accent-50/40" : "border-slate-200 hover:border-brand-300 hover:bg-slate-50"}`}>
              <input ref={pick} type="file" hidden accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <Icon name="upload" className={`mb-2 h-6 w-6 ${file ? "text-accent-600" : "text-slate-400"}`} />
              {file ? <p className="text-sm font-medium text-slate-800">{file.name} <span className="font-normal text-slate-500">({size(file.size)})</span></p>
                : <p className="text-sm text-slate-600"><span className="font-medium text-brand-700">Choose a file</span> or drop it here</p>}
              <p className="mt-1 text-xs text-slate-400">PDF, JPEG, PNG or WebP</p>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-4">
              <Btn disabled={busy || !file || !form.cat} onClick={upload}>{busy ? "Uploading…" : "Upload"}</Btn>
              {data.canEdit && !data.self && !cat?.confidential && <Check label="The employee can see it" checked={form.empSees} onChange={(e) => setForm({ ...form, empSees: e.target.checked })} />}
            </div>
          </Card>
        )}
      </div>

      <Card flush className="mt-6" title="Documents" subtitle={`${data.items.length} on file`}>
        {!groups.length && <Empty title="No documents yet" text={uploadable.length ? "Upload the first one above." : "HR hasn't added any documents yet."} />}
        {groups.map(({ c, items }: Any) => (
          <div key={c.k} className="border-b border-slate-100 last:border-0">
            <p className="bg-slate-50/70 px-5 py-2 text-xs font-semibold uppercase tracking-wider text-slate-500">{c.n} {c.confidential && <Badge tone="red">Confidential</Badge>}</p>
            {items.map((d: Any) => (
              <div key={d._id} className="flex flex-wrap items-center gap-3 px-5 py-3 animate-fade">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-50 text-brand-700"><Icon name="file" className="h-4 w-4" /></span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-slate-900">{d.title} <Badge tone={ST[d.st]?.tone ?? "slate"}>{ST[d.st]?.l ?? d.st}</Badge> {!d.empSees && <Badge tone="slate">HR only</Badge>}</p>
                  <p className="text-xs text-slate-500">
                    {d.file?.name} · {size(d.file?.size)} · added by {d.bn} on {fmtDate(String(d.at).slice(0, 10))}
                    {d.expires ? ` · expires ${fmtDate(d.expires)}` : ""}{d.vbn && d.st === "verified" && d.vbn !== d.bn ? ` · verified by ${d.vbn}` : ""}
                  </p>
                  {d.st === "rejected" && d.why && <p className="mt-0.5 text-xs text-red-700">Rejected: {d.why}</p>}
                  {d.note && <p className="mt-0.5 text-xs text-slate-500">{d.note}</p>}
                </div>
                <a href={`/api/documents/${d._id}/file`} target="_blank" rel="noopener" className={`${inputCls} !w-auto !py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-50`}>Open</a>
                <a href={`/api/documents/${d._id}/file?download=1`} className="text-xs font-medium text-slate-500 hover:text-brand-700" aria-label="Download"><Icon name="download" className="h-4 w-4" /></a>
                {data.canEdit && !data.self && d.st === "submitted" && <>
                  <Btn className="!py-1.5 text-xs" disabled={busy} onClick={() => review(d, true)}>Verify</Btn>
                  <Btn variant="sec" className="!py-1.5 text-xs" disabled={busy} onClick={() => review(d, false)}>Reject</Btn>
                </>}
                {(data.canEdit || (data.self && d.byEmp && d.st !== "verified")) && <Btn variant="ghost" className="!py-1.5 text-xs" disabled={busy} onClick={() => remove(d)}>Remove</Btn>}
              </div>
            ))}
          </div>
        ))}
      </Card>
    </>
  );
}
