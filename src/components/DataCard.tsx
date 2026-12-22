"use client";
import { useState } from "react";
import { Btn, Card, Msg } from "./ui";

/** Download every record as one file (a full backup kept by Layerix itself). */
export function DataCard() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");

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

  return (
    <Card title="Your data" subtitle="Download everything as one file.">
      <Msg err={err} ok={ok} />
      <p className="text-sm font-medium text-slate-800">Full export</p>
      <p className="mt-1 text-sm text-slate-600">Every record (people, payslips, attendance, requests, payments, audit log) as one compressed JSON file, with PAN and bank numbers readable. Uploaded files stay in your document store; the export lists them. Needs the full-backup permission and two-step login.</p>
      <div className="mt-3"><Btn type="button" variant="sec" disabled={busy} onClick={download}>Download full export</Btn></div>
    </Card>
  );
}
