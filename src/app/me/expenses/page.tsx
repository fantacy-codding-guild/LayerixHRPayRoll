"use client";
import { FormEvent, useMemo, useState } from "react";
import { api } from "@/lib/client";
import { Badge, Btn, Card, Check, Empty, Input, Msg, PageHeader, inputCls } from "@/components/ui";
import { useApi, useSubmit, type Any } from "@/components/hooks";
import { StatusBadge, Steps } from "@/components/RequestPage";
import { fmtDate, inr } from "@/lib/fmt";
import { todayIST } from "@/lib/dates";

const MODES = ["Bus", "Train", "Cab / auto", "Flight", "Other"];

/** Shrinks large photos in the browser before upload (receipts stay readable, storage stays small). PDFs are sent as they are. */
async function shrink(f: File): Promise<Blob> {
  if (!f.type.startsWith("image/") || f.size < 600_000) return f;
  const img = await createImageBitmap(f);
  const k = Math.min(1, 1600 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return await new Promise<Blob>((res) => c.toBlob((b) => res(b ?? f), "image/jpeg", 0.82));
}

export default function ExpensesPage() {
  const { data, err, reload } = useApi<Any>("/api/expenses");
  const [today] = useState(todayIST);
  const blank = { catId: "", date: today, km: "", foodProvided: false, amount: "", from: "", to: "", mode: "", ticketRef: "", item: "", vendor: "", billNo: "", reason: "" };
  const [f, setF] = useState<Any>(blank);
  const [editId, setEditId] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [title, setTitle] = useState("");
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const { run, busy } = useSubmit();
  const cat = useMemo(() => data?.categories?.find((c: Any) => c._id === f.catId), [data, f.catId]);

  if (!data) return <Msg err={err} />;
  const flagText = (k: string) => data.flagLabels[k] ?? k;
  const act = (fn: () => Promise<unknown>, done: string, after?: () => void) => run(async () => {
    setMsg({ err: "", ok: "" });
    try { await fn(); setMsg({ err: "", ok: done }); after?.(); reload(); } catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });
  const save = (e: FormEvent) => { e.preventDefault(); act(() => api(editId ? `/api/expenses/lines/${editId}` : "/api/expenses/lines", editId ? "PUT" : "POST", f), editId ? "Line updated." : "Line saved to your draft.", () => { setF({ ...blank, catId: f.catId, date: f.date }); setEditId(""); }); };
  const upload = (lineId: string, file?: File) => file && act(async () => {
    const fd = new FormData(); fd.append("lineId", lineId); fd.append("file", await shrink(file), file.name);
    const r = await fetch("/api/expenses/receipts", { method: "POST", body: fd });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Upload failed");
  }, "Receipt attached.");
  const drafts: Any[] = data.drafts;
  const selTotal = drafts.filter((d) => sel.has(d._id)).reduce((a, d) => a + d.amount, 0);
  const preview = cat?.kind === "per_km" ? Number(f.km || 0) * (cat.rate ?? 0) : cat?.kind === "per_day" ? (f.foodProvided ? cat.rateFoodProvided : cat.rateFoodNotProvided) ?? 0 : null;

  return (
    <>
      <PageHeader title="Expense claims" subtitle="Add what you spend as you go. When ready, choose the lines and submit them as one claim." />
      <Msg err={msg.err} ok={msg.ok} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card flush title={`Draft (${drafts.length})`} subtitle="Saved only for you until you submit." right={drafts.length ? <button className="text-xs font-medium text-brand-700" onClick={() => setSel(sel.size === drafts.length ? new Set() : new Set(drafts.map((d) => d._id)))}>{sel.size === drafts.length ? "Clear" : "Select all"}</button> : undefined}>
            {drafts.length ? (
              <div className="divide-y divide-slate-100">
                {drafts.map((d) => (
                  <div key={d._id} className="flex gap-3 px-5 py-3 text-sm">
                    <input type="checkbox" checked={sel.has(d._id)} onChange={() => { const s = new Set(sel); if (s.has(d._id)) s.delete(d._id); else s.add(d._id); setSel(s); }} className="mt-1 h-4 w-4 rounded border-slate-300 text-brand-600" />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-slate-900">{d.catName} <span className="font-normal text-slate-500">· {fmtDate(d.date)}</span></p>
                      <p className="text-xs text-slate-500">
                        {d.kind === "per_km" ? `${d.km} km × ${inr(d.rate)}` : d.kind === "per_day" ? `Food ${d.foodProvided ? "provided" : "not provided"} · ${inr(d.rate)}/day` : ""}
                        {d.from && ` ${d.from} → ${d.to}`}{d.item && ` ${d.item}`}{d.vendor && ` (${d.vendor})`}{d.billNo && ` · bill ${d.billNo}`}{d.reason && ` · ${d.reason}`}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        {d.flags.map((x: string) => <Badge key={x} tone="amber">{flagText(x)}</Badge>)}
                        {d.receipts.map((r: Any) => <span key={r.id} className="inline-flex items-center gap-1 text-xs"><a href={`/api/expenses/receipts/${r.id}`} target="_blank" rel="noreferrer" className="text-sapphire-600 underline">{r.name}</a><button onClick={() => act(() => api(`/api/expenses/receipts/${r.id}`, "DELETE"), "Receipt removed.")} className="text-red-500" aria-label="Remove receipt">×</button></span>)}
                        <label className="cursor-pointer text-xs font-medium text-brand-700">+ receipt<input type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => { upload(d._id, e.target.files?.[0]); e.target.value = ""; }} /></label>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="font-semibold text-slate-900">{inr(d.amount)}</p>
                      <button onClick={() => { setEditId(d._id); setF({ ...blank, ...d, km: d.km ?? "", amount: d.amount }); }} className="text-xs font-medium text-brand-700">Edit</button>{" "}
                      <button onClick={() => confirm("Delete this line?") && act(() => api(`/api/expenses/lines/${d._id}`, "DELETE"), "Line deleted.")} className="text-xs font-medium text-red-600">Delete</button>
                    </div>
                  </div>
                ))}
              </div>
            ) : <Empty title="Nothing in your draft" text="Add your first expense with the form." />}
            {sel.size > 0 && (
              <div className="flex flex-wrap items-end gap-3 border-t border-slate-100 bg-ivory/60 px-5 py-4">
                <div className="flex-1"><Input label="Claim title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Week 51 site visits" /></div>
                <Btn disabled={busy} onClick={() => act(() => api("/api/expenses/submit", "POST", { ids: [...sel], title }), "Claim submitted for approval.", () => { setSel(new Set()); setTitle(""); })}>Submit {sel.size} line(s), {inr(selTotal)}</Btn>
              </div>
            )}
          </Card>

          <Card flush title="My claims">
            {data.claims.length ? (
              <div className="divide-y divide-slate-100">
                {data.claims.map((r: Any) => (
                  <details key={r._id} className="px-5 py-3 text-sm">
                    <summary className="flex cursor-pointer flex-wrap items-center gap-2">
                      <span className="font-medium text-slate-900">{r.d.title || `${fmtDate(r.d.from)} to ${fmtDate(r.d.to)}`}</span>
                      <StatusBadge r={r} />
                      <span className="ml-auto font-semibold">{inr(r.d.amt)}{r.d.apAmt !== r.d.amt && r.st !== "pending" && <span className="ml-2 text-xs font-normal text-emerald-700">approved {inr(r.d.apAmt)}</span>}</span>
                    </summary>
                    <Steps r={r} />
                    <table className="mt-2 w-full text-xs">
                      <tbody className="divide-y divide-slate-100">
                        {r.d.lines.map((l: Any) => (
                          <tr key={l.id}><td className="py-1.5">{fmtDate(l.date)}</td><td>{l.catName}</td><td className="text-right">{inr(l.amount)}</td>
                            <td className="pl-3 text-right">{l.apSt === "rejected" ? <Badge tone="red">Rejected</Badge> : l.apSt === "reduced" ? <Badge tone="amber">{inr(l.apAmt)}</Badge> : null}</td></tr>
                        ))}
                      </tbody>
                    </table>
                    {(r.d.rev ?? []).flatMap((v: Any) => v.changes.map((c: Any) => <p key={`${v.at}-${c.id}`} className="mt-1 text-xs text-slate-600">{v.bn}: {c.action === "reject" ? "rejected" : `reduced ${inr(c.from)} → ${inr(c.to)}`} ({c.note})</p>))}
                    {r.st === "pending" && <button onClick={() => confirm("Withdraw this claim? Its lines go back to your draft.") && act(() => api(`/api/requests/${r._id}/cancel`, "POST"), "Claim withdrawn. Its lines are back in your draft.")} className="mt-2 text-xs font-medium text-red-600">Withdraw claim</button>}
                  </details>
                ))}
              </div>
            ) : <Empty title="No claims yet" />}
          </Card>
        </div>

        <Card title={editId ? "Edit line" : "Add an expense"}>
          <form onSubmit={save} className="space-y-4">
            <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Category</span>
              <select required value={f.catId} onChange={(e) => setF({ ...f, catId: e.target.value })} className={inputCls}>
                <option value="">Choose...</option>
                {data.categories.map((c: Any) => <option key={c._id} value={c._id}>{c.name}</option>)}
              </select>
            </label>
            <Input label="Date" type="date" required max={today} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
            {cat?.needsRoute && <div className="grid grid-cols-2 gap-3"><Input label="From" required value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /><Input label="To" required value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></div>}
            {cat?.kind === "per_km" && <Input label={`Distance (km) at ${inr(cat.rate)}/km`} type="number" min={0.1} step="0.1" required value={f.km} onChange={(e) => setF({ ...f, km: e.target.value })} hint="The amount is worked out for you and can't be changed." />}
            {cat?.kind === "per_day" && <Check label={`Food was provided (${inr(cat.rateFoodProvided)} instead of ${inr(cat.rateFoodNotProvided)})`} checked={f.foodProvided} onChange={(e) => setF({ ...f, foodProvided: e.target.checked })} />}
            {cat?.key === "ticket" && <div className="grid grid-cols-2 gap-3">
              <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Mode</span><select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })} className={inputCls}><option value="">Choose...</option>{MODES.map((m) => <option key={m}>{m}</option>)}</select></label>
              <Input label="Ticket / PNR" value={f.ticketRef} onChange={(e) => setF({ ...f, ticketRef: e.target.value })} /></div>}
            {cat?.key === "material" && <div className="grid grid-cols-2 gap-3"><Input label="Item" required value={f.item} onChange={(e) => setF({ ...f, item: e.target.value })} /><Input label="Vendor" value={f.vendor} onChange={(e) => setF({ ...f, vendor: e.target.value })} /></div>}
            {cat?.kind === "actual" && <div className="grid grid-cols-2 gap-3"><Input label="Amount (₹)" type="number" min={0.01} step="0.01" required value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /><Input label="Bill no." value={f.billNo} onChange={(e) => setF({ ...f, billNo: e.target.value })} /></div>}
            {cat && <Input label={`Reason${cat.needsReason ? " (at least 10 characters)" : " (optional)"}`} required={!!cat.needsReason} minLength={cat.needsReason ? 10 : undefined} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />}
            {preview != null && <p className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-800">Amount: <b>{inr(preview)}</b></p>}
            {cat?.receiptAbove != null && <p className="text-xs text-slate-500">{cat.receiptAbove === 0 ? "A bill is required" : `A bill is needed above ${inr(cat.receiptAbove)}`}{cat.receiptHard ? " before you can submit." : "; attach it after saving the line."}</p>}
            <div className="flex gap-2">
              <Btn disabled={busy || !f.catId} className="flex-1">{editId ? "Save line" : "Add to draft"}</Btn>
              {editId && <Btn type="button" variant="sec" onClick={() => { setEditId(""); setF(blank); }}>Cancel</Btn>}
            </div>
          </form>
        </Card>
      </div>
    </>
  );
}
