"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { Btn, Card, Msg, inputCls } from "./ui";

type P = { pending: { at: string; by?: string; due: string } | null; graceDays: number };
const day = (d: string) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });

/** Phase 7.9: take all your data with you, or close the account (30-day wait, can be cancelled). */
export function DataCard({ companyName }: { companyName: string }) {
  const [p, setP] = useState<P | null>(null);
  const [confirm, setConfirm] = useState("");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const load = () => api<P>("/api/company/deletion").then(setP).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);

  async function download() {
    setErr(""); setOk(""); setBusy(true);
    try {
      const r = await fetch("/api/company/export");
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Export failed");
      const name = /filename="([^"]+)"/.exec(r.headers.get("content-disposition") || "")?.[1] || "export.json.gz";
      const url = URL.createObjectURL(await r.blob());
      const a = Object.assign(document.createElement("a"), { href: url, download: name });
      a.click();
      URL.revokeObjectURL(url);
      setOk("Export downloaded. It contains readable PAN and bank numbers: keep it somewhere safe.");
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  async function act(fn: () => Promise<unknown>, done: string) {
    setErr(""); setOk(""); setBusy(true);
    try { await fn(); await load(); setOk(done); setAsking(false); setConfirm(""); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }

  return (
    <Card title="Your data" subtitle="Download everything, or close this company's account.">
      <Msg err={err} ok={ok} />
      <div className="space-y-6">
        <div>
          <p className="text-sm font-medium text-slate-800">Full export</p>
          <p className="mt-1 text-sm text-slate-600">Every record (people, payslips, attendance, requests, payments, audit log) as one compressed JSON file, with PAN and bank numbers readable. Uploaded files stay in your document store; the export lists them. Needs the full-backup permission and two-step login.</p>
          <div className="mt-3"><Btn type="button" variant="sec" disabled={busy} onClick={download}>Download full export</Btn></div>
        </div>
        <div className="border-t border-slate-100 pt-5">
          <p className="text-sm font-medium text-slate-800">Delete this company</p>
          {p?.pending ? (
            <div className="mt-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              <p><b>Deletion is scheduled for {day(p.pending.due)}</b>{p.pending.by ? `, requested by ${p.pending.by}` : ""}. Until then everything works as normal. After that date every record, file in Layerix storage and the company&apos;s encryption key are removed for good.</p>
              <div className="mt-3"><Btn type="button" variant="sec" disabled={busy} onClick={() => act(() => api("/api/company/deletion", "DELETE"), "Deletion cancelled. Nothing will be removed.")}>Cancel deletion</Btn></div>
            </div>
          ) : !asking ? (
            <>
              <p className="mt-1 text-sm text-slate-600">Removes all of {companyName || "this company"}&apos;s data after a {p?.graceDays ?? 30}-day wait, which any company-wide administrator can cancel. Download the full export first: payroll records must usually be kept for 8 years.</p>
              <div className="mt-3"><Btn type="button" variant="danger" disabled={busy} onClick={() => setAsking(true)}>Delete company...</Btn></div>
            </>
          ) : (
            <div className="mt-2 rounded-lg border border-red-200 bg-red-50 p-3">
              <label className="block text-sm text-red-800">Type <b>{companyName}</b> to confirm
                <input value={confirm} onChange={(e) => setConfirm(e.target.value)} className={`${inputCls} mt-1`} autoComplete="off" />
              </label>
              <div className="mt-3 flex flex-wrap gap-2">
                <Btn type="button" variant="danger" disabled={busy || confirm.trim().toLowerCase() !== companyName.trim().toLowerCase()} onClick={() => act(() => api("/api/company/deletion", "POST", { confirm }), "Deletion scheduled. Every administrator has been emailed.")}>Schedule deletion</Btn>
                <Btn type="button" variant="ghost" disabled={busy} onClick={() => { setAsking(false); setConfirm(""); }}>Keep the company</Btn>
              </div>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
