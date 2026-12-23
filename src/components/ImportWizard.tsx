"use client";
import Papa from "papaparse";
import { useState } from "react";
import { api } from "@/lib/client";
import { Badge, Btn, Card, Msg, inputCls } from "./ui";

export type Field = { key: string; label: string; required?: boolean; aliases?: string[] };
type Res = { row: number; status: "created" | "updated" | "skipped" | "error"; msg?: string };
type Parsed = { name: string; headers: string[]; rows: Record<string, string>[] };
type Add = { label: string; names: string[] }; // e.g. branches / departments the import creates

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export default function ImportWizard({
  fields, endpoint, extra = {}, sample = {}, templateKeys, templateName, templateHref, needOne, showMode, linkKeys,
}: {
  fields: Field[]; endpoint: string; extra?: object; sample?: Record<string, string>; templateKeys?: string[]; templateName: string;
  templateHref?: string; needOne?: string[]; showMode?: boolean;
  linkKeys?: string[]; // columns that point at other rows (Reports To, Role): sent again once everyone has been saved
}) {
  const [file, setFile] = useState<Parsed | null>(null);
  const [map, setMap] = useState<Record<string, string>>({});
  const [res, setRes] = useState<Res[] | null>(null);
  const [adds, setAdds] = useState<Add[]>([]);
  const [imported, setImported] = useState(false);
  const [mode, setMode] = useState<"update" | "skip">("update");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  function template() {
    const cols = fields.filter((f) => !templateKeys || templateKeys.includes(f.key));
    const csv = Papa.unparse([cols.map((f) => f.label), cols.map((f) => sample[f.key] ?? "")]);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv" }));
    a.download = templateName;
    a.click();
  }

  function loaded(name: string, headers: string[], rows: Record<string, string>[]) {
    if (!headers.length || !rows.length) return setErr("The file is empty or has no header row.");
    if (rows.length > 2000) return setErr("Max 2000 rows per file. Split the file.");
    const m: Record<string, string> = {};
    for (const fd of fields) {
      const names = [fd.label, fd.key, ...(fd.aliases ?? [])].map(norm);
      const h = headers.find((x) => names.includes(norm(x)));
      if (h) m[fd.key] = h;
    }
    setFile({ name, headers, rows });
    setMap(m);
  }

  async function pick(f: File) {
    setErr(""); setRes(null); setImported(false); setFile(null);
    if (f.name.toLowerCase().endsWith(".xlsx")) {
      setBusy(true);
      try {
        const fd = new FormData();
        fd.append("file", f);
        const r = await fetch("/api/import/parse", { method: "POST", body: fd });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || "Could not read the Excel file");
        loaded(f.name, j.headers, j.rows);
      } catch (x) { setErr((x as Error).message); }
      setBusy(false);
      return;
    }
    Papa.parse<Record<string, string>>(f, {
      header: true,
      skipEmptyLines: "greedy",
      transformHeader: (h) => h.replace(/^\uFEFF/, "").trim(),
      complete: (r) => loaded(f.name, (r.meta.fields ?? []).filter(Boolean), r.data),
      error: (e) => setErr(e.message),
    });
  }

  async function run(dryRun: boolean) {
    if (!file) return;
    const lost = fields.filter((f) => f.required && !map[f.key]);
    if (lost.length) return setErr(`Match the required column(s): ${lost.map((f) => f.label).join(", ")}`);
    if (needOne && !needOne.some((k) => map[k])) return setErr("Match at least one of: " + needOne.map((k) => fields.find((f) => f.key === k)?.label).join(" or "));
    setBusy(true); setErr("");
    try {
      const payload = file.rows
        .map((r, i) => {
          const o: Record<string, unknown> = { _row: i + 2 };
          let any = false;
          for (const f of fields) {
            const h = map[f.key];
            if (h) { o[f.key] = r[h] ?? ""; if (String(r[h] ?? "").trim()) any = true; }
          }
          return any ? o : null;
        })
        .filter(Boolean);
      // every email and ID in the file, so a row may name a manager who comes later in it
      const people = linkKeys ? payload.flatMap((r) => [r!.email, r!.eid]).map((x) => String(x ?? "").trim()).filter(Boolean) : [];
      const all: Res[] = [];
      const made = new Map<string, Map<string, string>>(); // label -> lower-case name -> name (chunks may repeat a name)
      for (let i = 0; i < payload.length; i += 200) {
        const j = await api<{ results: Res[]; adds?: Add[] }>(endpoint, "POST", { ...extra, dryRun, mode, rows: payload.slice(i, i + 200), ...(linkKeys ? { people } : {}) });
        all.push(...j.results);
        for (const a of j.adds ?? []) { const m = made.get(a.label) ?? new Map(); a.names.forEach((n) => m.set(n.toLowerCase(), n)); made.set(a.label, m); }
      }
      if (linkKeys && !dryRun) {
        const saved = new Set(all.filter((x) => x.status === "created" || x.status === "updated").map((x) => x.row)); // never rows that were refused or skipped
        const again = payload.filter((r) => saved.has(Number(r!._row)) && linkKeys.some((k) => String(r![k] ?? "").trim()));
        for (let i = 0; i < again.length; i += 100) {
          const j = await api<{ results: Res[] }>(endpoint, "POST", { ...extra, link: true, rows: again.slice(i, i + 100) });
          for (const x of j.results) { const k = all.findIndex((y) => y.row === x.row); if (k >= 0) all[k] = x; else all.push(x); }
        }
      }
      setRes(all);
      setAdds([...made].map(([label, m]) => ({ label, names: [...m.values()] })));
      setImported(!dryRun);
    } catch (x) { setErr((x as Error).message); }
    setBusy(false);
  }

  const count = (s: Res["status"]) => res?.filter((r) => r.status === s).length ?? 0;
  const good = count("created") + count("updated");
  const bad = res?.filter((r) => r.status === "error") ?? [];

  return (
    <div className="space-y-6">
      <Msg err={err} />
      <Card title="Upload file" subtitle="Excel (.xlsx) or CSV, first row = column headings"
        right={templateHref
          ? <a href={templateHref} className="text-sm font-medium text-brand-600 hover:text-brand-700">Download Excel template</a>
          : <button type="button" onClick={template} className="text-sm font-medium text-brand-600 hover:text-brand-700">Download CSV template</button>}>
        <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 px-6 py-8 text-center hover:border-brand-400 hover:bg-brand-50/40">
          <span className="text-sm font-medium text-slate-700">{file ? file.name : "Choose a .xlsx or .csv file"}</span>
          <span className="mt-1 text-xs text-slate-500">{file ? `${file.rows.length} rows, ${file.headers.length} columns. Click to choose another.` : "Up to 2000 rows"}</span>
          <input type="file" accept=".csv,.xlsx,text/csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) pick(f); e.target.value = ""; }} />
        </label>
        <p className="mt-3 text-xs text-slate-500">
          Dates: DD/MM/YYYY or YYYY-MM-DD. In CSV files opened in Excel, format account, UAN and phone columns as Text first, otherwise Excel turns them into 5.01E+13. A real .xlsx file avoids this.
        </p>
      </Card>

      {file && !imported && (
        <Card title="Match columns" subtitle="Choose which column of your file feeds each field. Fields left unmatched stay empty.">
          <div className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
            {fields.map((f) => (
              <label key={f.key} className="flex items-center gap-3 text-sm">
                <span className="w-44 shrink-0 text-slate-700">{f.label}{f.required && <span className="text-red-600"> *</span>}</span>
                <select className={inputCls} value={map[f.key] ?? ""} onChange={(e) => { setMap({ ...map, [f.key]: e.target.value }); setRes(null); }}>
                  <option value="">Leave empty</option>
                  {file.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                </select>
              </label>
            ))}
          </div>
          {showMode && (
            <div className="mt-5 flex flex-wrap items-center gap-5 border-t border-slate-100 pt-4 text-sm text-slate-700">
              <span className="font-medium">If the email already exists:</span>
              <label className="flex items-center gap-2"><input type="radio" checked={mode === "update"} onChange={() => { setMode("update"); setRes(null); }} /> Update with the filled cells</label>
              <label className="flex items-center gap-2"><input type="radio" checked={mode === "skip"} onChange={() => { setMode("skip"); setRes(null); }} /> Skip</label>
            </div>
          )}
          <div className="mt-5"><Btn disabled={busy} onClick={() => run(true)}>{busy ? "Checking..." : "Check file (nothing is saved yet)"}</Btn></div>
        </Card>
      )}

      {res && (
        <Card title={imported ? "Import finished" : "Check result"}>
          <div className="mb-4 flex flex-wrap gap-2">
            <Badge tone="green">{imported ? "Created" : "Will create"}: {count("created")}</Badge>
            <Badge tone="blue">{imported ? "Updated" : "Will update"}: {count("updated")}</Badge>
            {count("skipped") > 0 && <Badge tone="slate">Skipped: {count("skipped")}</Badge>}
            <Badge tone={bad.length ? "red" : "slate"}>Rows with errors: {bad.length}</Badge>
          </div>
          {adds.length > 0 && (
            <div className="mb-4 rounded-lg border border-accent-100 bg-accent-50 p-3 text-sm text-slate-700">
              {adds.map((a) => (
                <p key={a.label}><b>{imported ? "Created" : "Will create"} {a.names.length} new {a.label}{a.names.length === 1 ? "" : a.label.endsWith("ch") ? "es" : "s"}:</b> {a.names.join(", ")}</p>
              ))}
              {adds.some((a) => a.label === "branch") && <p className="mt-1 text-xs text-slate-500">New branches start with the company&apos;s own state. Check each one under Organisation and roles: the state decides professional tax.</p>}
            </div>
          )}
          {bad.length > 0 && (
            <div className="mb-4 max-h-64 overflow-auto rounded-lg border border-slate-200 text-xs">
              <table className="w-full text-left">
                <thead className="sticky top-0 bg-slate-50 text-slate-500"><tr><th className="px-3 py-2">File row</th><th>Problem</th></tr></thead>
                <tbody className="divide-y divide-slate-100">{bad.slice(0, 300).map((b) => <tr key={b.row}><td className="px-3 py-2">{b.row}</td><td className="py-2 pr-3">{b.msg}</td></tr>)}</tbody>
              </table>
            </div>
          )}
          {!imported ? (
            <div className="flex flex-wrap items-center gap-3">
              <Btn disabled={busy || good === 0} onClick={() => run(false)}>{busy ? "Importing..." : `Import ${good} valid row(s)`}</Btn>
              {bad.length > 0 && <span className="text-xs text-slate-500">Rows with errors are skipped. Fix them in the file and import again; nothing is duplicated.</span>}
            </div>
          ) : (
            <Btn variant="sec" onClick={() => { setFile(null); setRes(null); setImported(false); }}>Import another file</Btn>
          )}
        </Card>
      )}
    </div>
  );
}
