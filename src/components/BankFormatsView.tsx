"use client";
import { useRef, useState } from "react";
import { api } from "@/lib/client";
import { Badge, Btn, Card, Check, Empty, Input, Msg, PageHeader, inputCls } from "./ui";
import { Icon } from "./icons";
import { useApi, useSubmit, type Any } from "./hooks";

// Bank file formats: upload the bank's own blank bulk-payment file, map each column once; map its result file too.
// Nothing about a bank is hard-coded.

const RESP = [["ref", "Line reference"], ["acc", "Account number"], ["amount", "Amount"], ["status", "Status"], ["utr", "UTR / bank reference"], ["reason", "Failure reason"], ["date", "Payment date"]] as const;
const empty = { name: "", bank: "", format: "xlsx", delimiter: ",", header: true, isDefault: false, columns: [] as Any[], resp: {} as Any, okWords: "" };

async function inspect(file: File) {
  const fd = new FormData();
  fd.append("file", file);
  const r = await fetch("/api/bank-templates/inspect", { method: "POST", body: fd });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || "Could not read this file");
  return j;
}

export default function BankFormatsView() {
  const { data, err, reload } = useApi<Any>("/api/bank-templates");
  const [v, setV] = useState<Any | null>(null);
  const [respHeads, setRespHeads] = useState<string[]>([]);
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const [look, setLook] = useState<string | null>(null);
  const { run, busy } = useSubmit();
  const upRef = useRef<HTMLInputElement>(null), resRef = useRef<HTMLInputElement>(null);
  const fields: Record<string, string> = data?.fields ?? {};

  const fromSample = (f?: File) => f && run(async () => {
    setMsg({ err: "", ok: "" });
    try { const j = await inspect(f); setV({ ...(v ?? empty), format: j.format, columns: j.columns, name: v?.name || f.name.replace(/\.[^.]+$/, "") }); }
    catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });
  const fromResult = (f?: File) => f && run(async () => {
    setMsg({ err: "", ok: "" });
    try { const j = await inspect(f); setRespHeads(j.headers); setV({ ...v, resp: { ...j.resp, ...Object.fromEntries(Object.entries(v.resp ?? {}).filter(([, x]) => x)) } }); }
    catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });
  const save = () => run(async () => {
    setMsg({ err: "", ok: "" });
    try {
      const resp = Object.fromEntries(Object.entries(v.resp ?? {}).filter(([k, x]) => k !== "okWords" && x));
      const okWords = String(v.okWords ?? "").split(",").map((x) => x.trim()).filter(Boolean);
      const body = { name: v.name, bank: v.bank || undefined, format: v.format, delimiter: v.format === "xlsx" ? undefined : v.delimiter, header: v.header, isDefault: v.isDefault, columns: v.columns, resp: { ...resp, ...(okWords.length ? { okWords } : {}) } };
      await api(v._id ? `/api/bank-templates/${v._id}` : "/api/bank-templates", v._id ? "PUT" : "POST", body);
      setMsg({ err: "", ok: `Saved "${v.name}". A second person who releases payments must approve it before it can be used.` });
      setV(null); setRespHeads([]); reload();
    } catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });
  const remove = (t: Any) => run(async () => {
    if (!window.confirm(`Remove the bank format "${t.name}"?`)) return;
    try { await api(`/api/bank-templates/${t._id}`, "DELETE"); reload(); } catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });
  const approve = (t: Any) => run(async () => {
    setMsg({ err: "", ok: "" });
    try { await api(`/api/bank-templates/${t._id}/approve`, "POST", { seen: t.updatedAt }); setLook(null); setMsg({ err: "", ok: `"${t.name}" approved. It can now be used for bank files.` }); reload(); }
    catch (x) { setMsg({ err: (x as Error).message, ok: "" }); reload(); }
  });
  const setCol = (i: number, patch: Any) => setV({ ...v, columns: v.columns.map((c: Any, j: number) => (j === i ? { ...c, ...patch } : c)) });

  return (
    <>
      <PageHeader title="Bank file formats" subtitle="Upload your bank's blank bulk-payment file once and say what goes in each column. Batches are then filled in exactly that format."
        actions={data?.canEdit && !v && <Btn onClick={() => setV({ ...empty })}><Icon name="plus" className="h-4 w-4" />New format</Btn>} />
      <Msg err={err || msg.err} ok={msg.ok} />

      {v && (
        <Card className="mb-6 animate-rise" title={v._id ? `Edit: ${v.name}` : "New bank format"} subtitle="1. Upload the bank's sample file. 2. Check each column. 3. Optionally, map the bank's result file.">
          <div className="grid gap-4 md:grid-cols-4">
            <Input label="Name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="SBI bulk NEFT" />
            <Input label="Bank" value={v.bank} onChange={(e) => setV({ ...v, bank: e.target.value })} placeholder="State Bank of India" />
            <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">File type</span>
              <select className={inputCls} value={v.format} onChange={(e) => setV({ ...v, format: e.target.value })}><option value="xlsx">Excel (.xlsx)</option><option value="csv">CSV</option><option value="txt">Text (.txt)</option></select>
            </label>
            {v.format !== "xlsx" && (
              <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Separator</span>
                <select className={inputCls} value={v.delimiter} onChange={(e) => setV({ ...v, delimiter: e.target.value })}><option value=",">Comma ,</option><option value=";">Semicolon ;</option><option value="|">Pipe |</option><option value={"\t"}>Tab</option></select>
              </label>
            )}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-4">
            <input ref={upRef} type="file" accept=".xlsx,.csv,.txt" hidden onChange={(e) => fromSample(e.target.files?.[0])} />
            <Btn variant="sec" disabled={busy} onClick={() => upRef.current?.click()}><Icon name="upload" className="h-4 w-4" />{v.columns.length ? "Upload a different sample" : "Upload the bank's sample file"}</Btn>
            <Check label="First row is headings" checked={v.header} onChange={() => setV({ ...v, header: !v.header })} />
            <Check label="Use by default" checked={!!v.isDefault} onChange={() => setV({ ...v, isDefault: !v.isDefault })} />
          </div>

          {v.columns.length > 0 && (
            <div className="mt-5 overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-sm">
                <thead><tr className="bg-slate-50 text-xs text-slate-500"><th className="px-3 py-2 text-left font-medium">Bank&apos;s column</th><th className="px-3 py-2 text-left font-medium">Filled with</th><th className="px-3 py-2 text-left font-medium">Fixed value</th></tr></thead>
                <tbody>
                  {v.columns.map((c: Any, i: number) => (
                    <tr key={i} className="border-t border-slate-100">
                      <td className="px-3 py-2 font-medium text-slate-800">{c.header}</td>
                      <td className="px-3 py-1.5"><select className={`${inputCls} py-1.5`} value={c.field} onChange={(e) => setCol(i, { field: e.target.value })}>{Object.entries(fields).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
                      <td className="px-3 py-1.5">{c.field === "fixed" ? <input className={`${inputCls} py-1.5`} value={c.value ?? ""} placeholder="e.g. your debit account" onChange={(e) => setCol(i, { value: e.target.value })} /> : <span className="text-xs text-slate-400">–</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="mt-6 rounded-lg border border-slate-200 bg-slate-50/50 p-4">
            <div className="flex flex-wrap items-center gap-3">
              <p className="flex-1 text-sm font-semibold text-slate-900">Bank&apos;s result file <span className="font-normal text-slate-500">(to mark lines paid or failed automatically)</span></p>
              <input ref={resRef} type="file" accept=".xlsx,.csv,.txt" hidden onChange={(e) => fromResult(e.target.files?.[0])} />
              <Btn variant="sec" disabled={busy} onClick={() => resRef.current?.click()}><Icon name="upload" className="h-4 w-4" />Upload a sample result file</Btn>
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {RESP.map(([k, l]) => (
                <label key={k} className="block"><span className="mb-1 block text-xs font-medium text-slate-600">{l}</span>
                  {respHeads.length
                    ? <select className={`${inputCls} py-1.5`} value={v.resp?.[k] ?? ""} onChange={(e) => setV({ ...v, resp: { ...v.resp, [k]: e.target.value } })}><option value="">Not in the file</option>{respHeads.map((h) => <option key={h}>{h}</option>)}</select>
                    : <input className={`${inputCls} py-1.5`} placeholder="Column heading" value={v.resp?.[k] ?? ""} onChange={(e) => setV({ ...v, resp: { ...v.resp, [k]: e.target.value } })} />}
                </label>
              ))}
              <Input label="Words that mean paid" hint="Comma separated. Default: success, paid, processed, credited..." value={v.okWords} onChange={(e) => setV({ ...v, okWords: e.target.value })} />
            </div>
            <p className="mt-2 text-xs text-slate-500">Lines are matched by line reference, else by account number and amount. Anything unmatched is listed for you to check; nothing is guessed.</p>
          </div>

          <div className="mt-5 flex gap-2">
            <Btn disabled={busy || !v.name || v.columns.length < 2} onClick={save}>Save format</Btn>
            <Btn variant="ghost" onClick={() => { setV(null); setRespHeads([]); }}>Cancel</Btn>
          </div>
        </Card>
      )}

      <Card flush title="Formats">
        {(data?.items ?? []).map((t: Any) => (
          <div key={t._id} className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-4 last:border-0">
            <div className="min-w-0 flex-1">
              <p className="font-serif text-[15px] font-semibold text-slate-900">{t.name} {t.isDefault && <Badge tone="blue">Default</Badge>}{" "}
                {t.ok ? <Badge tone="green">Approved by {t.okBn}</Badge> : <Badge tone="gold">Waiting for approval</Badge>}</p>
              <p className="mt-0.5 text-xs text-slate-500">{t.bank ? `${t.bank} · ` : ""}{String(t.format).toUpperCase()} · {t.columns.length} columns · {t.resp?.ref || t.resp?.acc ? "result file mapped" : "result file not mapped"}{t.bn ? ` · last changed by ${t.bn}` : ""}</p>
              {look === t._id && (
                <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200 animate-fade">
                  <table className="w-full text-sm">
                    <thead><tr className="bg-slate-50 text-xs text-slate-500"><th className="px-3 py-1.5 text-left font-medium">Bank&apos;s column</th><th className="px-3 py-1.5 text-left font-medium">Filled with</th></tr></thead>
                    <tbody>{t.columns.map((c: Any, i: number) => (
                      <tr key={i} className="border-t border-slate-100"><td className="px-3 py-1.5 text-slate-800">{c.header}</td>
                        <td className="px-3 py-1.5">{c.field === "fixed" ? <span className="font-semibold text-amber-800">Fixed: {c.value}</span> : fields[c.field] ?? c.field}</td></tr>
                    ))}</tbody>
                  </table>
                  <p className="border-t border-slate-100 px-3 py-2 text-xs text-slate-500">Check every fixed value, especially account numbers: they go on every row of every bank file.</p>
                </div>
              )}
            </div>
            {!t.ok && data.canApprove && String(t.by) !== data.me && <>
              {look === t._id
                ? <Btn className="!py-1.5" disabled={busy} onClick={() => approve(t)}>Approve this version</Btn>
                : <Btn variant="sec" className="!py-1.5" onClick={() => setLook(t._id)}>Review</Btn>}
            </>}
            {data.canEdit && <>
              <Btn variant="sec" className="!py-1.5" onClick={() => { setV({ ...empty, ...t, okWords: (t.resp?.okWords ?? []).join(", "), resp: t.resp ?? {} }); setRespHeads([]); }}>Edit</Btn>
              <Btn variant="ghost" className="!py-1.5" onClick={() => remove(t)}>Remove</Btn>
            </>}
          </div>
        ))}
        {data && !data.items.length && <Empty title="No bank formats yet" text="Until you add one, bank files use a simple standard layout." />}
      </Card>
    </>
  );
}
