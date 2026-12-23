"use client";
import { useState } from "react";
import { api } from "@/lib/client";
import { Btn, Card, Msg, inputCls } from "./ui";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
type BackupFile = { _id: string; filename?: string; metadata?: Record<string, unknown>; data: string };
type Backup = { format: string; exportedAt?: string; meta?: { company?: string; by?: string }; collections: Record<string, A[]>; files?: BackupFile[] };
type Result = { mode: string; counts: Record<string, { added: number; removed?: number; skipped?: number }>; files: { added: number; skipped: number } | null; own?: number };

const BATCH = 1_500_000; // characters of JSON per request: well under Vercel's 4.5 MB request limit
const PART = 2_000_000; // base64 characters per file part (a multiple of 4, so every part decodes on its own)
const day = (d?: string) => (d ? new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
const SHOW: [string, string][] = [["users", "people"], ["payslips", "payslips"], ["atts", "attendance days"], ["reqs", "requests"], ["expenselines", "expense lines"], ["payables", "payments"], ["audits", "audit rows"]];

/** Reads a backup file in the browser: .json.gz (as downloaded) or plain .json. */
async function readBackup(f: File): Promise<Backup> {
  const head = new Uint8Array(await f.slice(0, 2).arrayBuffer());
  const gz = head[0] === 0x1f && head[1] === 0x8b;
  const text = gz ? await new Response(f.stream().pipeThrough(new DecompressionStream("gzip"))).text() : await f.text();
  let j: A;
  try { j = JSON.parse(text); } catch { throw new Error("This file can't be read as a backup."); }
  if (!String(j?.format ?? "").startsWith("layerix-export/") || typeof j.collections !== "object") throw new Error("This isn't a Layerix backup file (download one with the button above).");
  return j as Backup;
}

/** Full backup in one click, and restore in one click (replace everything, or add what's missing). */
export function DataCard() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const [withFiles, setWithFiles] = useState(false);
  const [b, setB] = useState<Backup | null>(null);
  const [bName, setBName] = useState("");
  const [mode, setMode] = useState<"replace" | "merge">("merge");
  const [restoreFiles, setRestoreFiles] = useState(true);
  const [confirm, setConfirm] = useState("");
  const [progress, setProgress] = useState("");
  const [result, setResult] = useState<Result | null>(null);

  async function download(files: boolean, note = true) {
    const r = await fetch(`/api/company/export${files ? "?files=1" : ""}`);
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Backup download failed");
    const name = /filename="([^"]+)"/.exec(r.headers.get("content-disposition") || "")?.[1] || "backup.json.gz";
    const url = URL.createObjectURL(await r.blob());
    Object.assign(document.createElement("a"), { href: url, download: name }).click();
    URL.revokeObjectURL(url);
    if (note) setOk("Backup downloaded. It contains readable PAN and bank numbers: keep it somewhere safe.");
  }

  async function run(fn: () => Promise<void>) {
    setErr(""); setOk(""); setBusy(true);
    try { await fn(); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); setProgress(""); }
  }

  async function pick(f: File) {
    setResult(null); setConfirm("");
    await run(async () => {
      const j = await readBackup(f);
      setB(j); setBName(f.name); setRestoreFiles(!!j.files?.length);
    });
  }

  async function restore() {
    if (!b) return;
    await run(async () => {
      if (mode === "replace") {
        setProgress("Saving a copy of the current data to your computer first...");
        await download(false, false);
      }
      const files = restoreFiles && !!b.files?.length;
      const { rid, cols } = await api<{ rid: string; cols: string[] }>("/api/company/restore", "POST", { step: "start", mode, files, company: b.meta?.company, exportedAt: b.exportedAt });
      const take = Object.entries(b.collections).filter(([c]) => cols.includes(c));
      const total = take.reduce((n, [, d]) => n + d.length, 0);
      let sent = 0;
      for (const [col, docs] of take) {
        let batch: A[] = [], size = 0;
        const send = async () => {
          await api("/api/company/restore", "POST", { step: "docs", rid, col, docs: batch });
          sent += batch.length; batch = []; size = 0;
          setProgress(`Uploading records: ${sent} of ${total}`);
        };
        for (const d of docs) {
          const n = JSON.stringify(d).length;
          if (batch.length && size + n > BATCH) await send();
          batch.push(d); size += n;
        }
        if (batch.length) await send();
      }
      if (files) {
        let i = 0;
        for (const f of b.files!) {
          i++;
          const parts = Math.max(1, Math.ceil(f.data.length / PART));
          for (let n = 0; n < parts; n++) {
            setProgress(`Uploading files: ${i} of ${b.files!.length}`);
            await api("/api/company/restore", "POST", { step: "file", rid, id: f._id, n, parts, filename: f.filename, metadata: f.metadata, data: f.data.slice(n * PART, (n + 1) * PART) });
          }
        }
      }
      setProgress("Applying the backup...");
      const r = await api<Result>("/api/company/restore", "POST", { step: "finish", rid });
      setResult(r); setB(null); setConfirm("");
      setOk(mode === "replace" ? "Backup restored. Reload the page; if you are asked to sign in, sign in again." : "Missing records added from the backup.");
    });
  }

  const n = (c: string) => b?.collections?.[c]?.length ?? 0;
  const canGo = !!b && !busy && (mode === "merge" || confirm.trim().toUpperCase() === "REPLACE");

  return (
    <Card title="Your data" subtitle="Download a full backup in one click, and restore one in one click.">
      <Msg err={err} ok={ok} />
      <div className="space-y-6">
        <div>
          <p className="text-sm font-medium text-slate-800">Download a full backup</p>
          <p className="mt-1 text-sm text-slate-600">Every record (company settings, people, salaries, payslips, attendance, leave, expenses, payments, organisation, audit log) as one compressed file, with PAN and bank numbers readable. Logins (passwords and two-step login) are never included.</p>
          <label className="mt-3 flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={withFiles} onChange={(e) => setWithFiles(e.target.checked)} />
            Include documents and receipts kept in Layerix storage (bigger file)
          </label>
          <div className="mt-3"><Btn type="button" variant="sec" disabled={busy} onClick={() => run(() => download(withFiles))}>Download full backup</Btn></div>
        </div>

        <div className="border-t border-slate-100 pt-5">
          <p className="text-sm font-medium text-slate-800">Restore a backup</p>
          <p className="mt-1 text-sm text-slate-600">Choose a backup file downloaded above (.json.gz). Nothing changes until you press Restore.</p>
          <input type="file" accept=".gz,.json,application/gzip,application/json" disabled={busy} className="mt-3 block text-sm"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) pick(f); e.target.value = ""; }} />

          {b && (
            <div className="mt-4 space-y-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm">
              <div>
                <p className="font-medium text-slate-800">{bName}</p>
                <p className="text-slate-600">{b.meta?.company ? `${b.meta.company}, ` : ""}saved {day(b.exportedAt)}{b.meta?.by ? ` by ${b.meta.by}` : ""}</p>
                <p className="mt-1 text-slate-600">{SHOW.filter(([c]) => n(c)).map(([c, l]) => `${n(c)} ${l}`).join(" · ") || "No records"}{b.files?.length ? ` · ${b.files.length} files` : ""}</p>
              </div>
              <fieldset className="space-y-2">
                <label className="flex items-start gap-2">
                  <input type="radio" className="mt-1" checked={mode === "merge"} onChange={() => setMode("merge")} />
                  <span><b>Add missing only.</b> Records in the backup that aren&apos;t here are added. Nothing here is changed or removed.</span>
                </label>
                <label className="flex items-start gap-2">
                  <input type="radio" className="mt-1" checked={mode === "replace"} onChange={() => setMode("replace")} />
                  <span><b>Replace everything.</b> The company&apos;s records become exactly the backup&apos;s; anything added since is removed. Your own role, pay, payslips, attendance and claims stay as they are now. A copy of the current data is downloaded to your computer first. The audit log is kept.</span>
                </label>
              </fieldset>
              {!!b.files?.length && (
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={restoreFiles} onChange={(e) => setRestoreFiles(e.target.checked)} />
                  Also restore the {b.files.length} documents and receipts in this backup (files already here are kept)
                </label>
              )}
              <p className="text-xs text-slate-500">Logins are not in backups: people who exist here keep their password and two-step login; anyone else uses <b>First time login</b> on the sign-in page to set a password. Storage passwords (SharePoint, NAS, S3) must be entered again.</p>
              {mode === "replace" && (
                <label className="block text-sm text-red-800">Type <b>REPLACE</b> to confirm
                  <input value={confirm} onChange={(e) => setConfirm(e.target.value)} className={`${inputCls} mt-1 max-w-xs`} autoComplete="off" />
                </label>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <Btn type="button" variant={mode === "replace" ? "danger" : "pri"} disabled={!canGo} onClick={restore}>{busy ? "Restoring..." : mode === "replace" ? "Replace everything" : "Add missing records"}</Btn>
                <Btn type="button" variant="ghost" disabled={busy} onClick={() => { setB(null); setConfirm(""); }}>Cancel</Btn>
                {progress && <span className="text-xs text-slate-600">{progress}</span>}
              </div>
            </div>
          )}

          {result && (
            <div className="mt-4 rounded-lg border border-accent-100 bg-accent-50 p-3 text-sm text-slate-700">
              <p className="font-medium">Restore finished ({result.mode === "replace" ? "replace everything" : "add missing only"})</p>
              <p className="mt-1">{SHOW.filter(([c]) => result.counts[c]?.added).map(([c, l]) => `${result.counts[c].added} ${l}`).join(" · ") || "No new records"}{result.files ? ` · ${result.files.added} files added` : ""}</p>
              {!!result.own && <p className="mt-1">{result.own} {result.own === 1 ? "record" : "records"} about you in the file {result.own === 1 ? "was" : "were"} not used: nobody can restore their own pay, claims, attendance or role. If any are missing here, ask someone else in HR to restore the same file with <b>Add missing only</b>.</p>}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
