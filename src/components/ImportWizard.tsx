"use client";
import Papa from "papaparse";
import { useState } from "react";
import { api } from "../lib/client";
import { Btn, Card, Msg, inputCls } from "./ui";

export type Field = {
  key: string;
  label: string;
  required?: boolean;
  aliases?: string[];
};
type Res = {
  row: number;
  status: "created" | "updated" | "skipped" | "error";
  msg?: string;
};
type Parsed = {
  name: string;
  headers: string[];
  rows: Record<string, string>[];
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export default function ImportWizard({
  fields,
  endpoint,
  extra = {},
  sample,
  templateName,
  needOne,
  showMode,
}: {
  fields: Field[];
  endpoint: string;
  extra?: object;
  sample: string[];
  templateName: string;
  needOne?: string[];
  showMode?: boolean;
}) {
  const [file, setFile] = useState<Parsed | null>(null);
  const [map, setMap] = useState<Record<string, string>>({});
  const [res, setRes] = useState<Res[] | null>(null);
  const [imported, setImported] = useState(false);
  const [mode, setMode] = useState<"update" | "skip">("update");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  function template() {
    const csv = Papa.unparse([fields.map((f) => f.label), sample]);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = templateName;
    a.click();
  }

  function pick(f: File) {
    setErr("");
    setRes(null);
    setImported(false);
    Papa.parse<Record<string, string>>(f, {
      header: true,
      skipEmptyLines: "greedy",
      transformHeader: (h) => h.replace(/^\uFEFF/, "").trim(),
      complete: (r) => {
        const headers = (r.meta.fields ?? []).filter(Boolean);
        if (!headers.length || !r.data.length)
          return setErr("The file is empty or has no header row.");
        if (r.data.length > 2000)
          return setErr("Max 2000 rows per file. Split the file.");
        const m: Record<string, string> = {};
        for (const fd of fields) {
          const names = [fd.label, fd.key, ...(fd.aliases ?? [])].map(norm);
          const h = headers.find((x) => names.includes(norm(x)));
          if (h) m[fd.key] = h;
        }
        setFile({ name: f.name, headers, rows: r.data });
        setMap(m);
      },
      error: (e) => setErr(e.message),
    });
  }

  async function run(dryRun: boolean) {
    if (!file) return;
    const lost = fields.filter((f) => f.required && !map[f.key]);
    if (lost.length)
      return setErr(
        `Map the required column(s): ${lost.map((f) => f.label).join(", ")}`,
      );
    if (needOne && !needOne.some((k) => map[k]))
      return setErr(
        "Map at least one of: " +
          needOne
            .map((k) => fields.find((f) => f.key === k)?.label)
            .join(" / "),
      );
    setBusy(true);
    setErr("");
    try {
      const payload = file.rows
        .map((r, i) => {
          const o: Record<string, unknown> = { _row: i + 2 };
          let any = false;
          for (const f of fields) {
            const h = map[f.key];
            if (h) {
              o[f.key] = r[h] ?? "";
              if (String(r[h] ?? "").trim()) any = true;
            }
          }
          return any ? o : null;
        })
        .filter(Boolean);
      const all: Res[] = [];
      for (let i = 0; i < payload.length; i += 200) {
        const j = await api<{ results: Res[] }>(endpoint, "POST", {
          ...extra,
          dryRun,
          mode,
          rows: payload.slice(i, i + 200),
        });
        all.push(...j.results);
      }
      setRes(all);
      setImported(!dryRun);
    } catch (x) {
      setErr((x as Error).message);
    }
    setBusy(false);
  }

  const count = (s: Res["status"]) =>
    res?.filter((r) => r.status === s).length ?? 0;
  const good = count("created") + count("updated");
  const bad = res?.filter((r) => r.status === "error") ?? [];

  return (
    <>
      <Msg err={err} />
      <Card
        title="1. Choose a CSV file"
        right={
          <button
            type="button"
            onClick={template}
            className="text-sm text-indigo-600"
          >
            Download template
          </button>
        }
      >
        <input
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) pick(f);
          }}
        />
        <p className="mt-2 text-xs text-gray-500">
          Excel: File → Save As → CSV UTF-8. Format account / UAN / phone
          columns as Text first so Excel doesn&apos;t turn them into 5.01E+13.
          Dates: DD/MM/YYYY or YYYY-MM-DD.
        </p>
        {file && (
          <p className="mt-2 text-sm">
            Loaded <b>{file.name}</b>: {file.rows.length} rows,{" "}
            {file.headers.length} columns
          </p>
        )}
      </Card>

      {file && !imported && (
        <Card title="2. Match columns">
          <p className="mb-3 text-sm text-gray-600">
            Choose which column of your file feeds each field. Unmatched fields
            are left empty (null).
          </p>
          <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {fields.map((f) => (
              <label key={f.key} className="flex items-center gap-2 text-sm">
                <span className="w-40 shrink-0">
                  {f.label}
                  {f.required && <span className="text-red-600"> *</span>}
                </span>
                <select
                  className={inputCls}
                  value={map[f.key] ?? ""}
                  onChange={(e) => {
                    setMap({ ...map, [f.key]: e.target.value });
                    setRes(null);
                  }}
                >
                  <option value="">— leave empty —</option>
                  {file.headers.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {showMode && (
            <div className="mt-4 text-sm">
              <span className="mr-3 font-medium">
                If the email already exists:
              </span>
              <label className="mr-4">
                <input
                  type="radio"
                  checked={mode === "update"}
                  onChange={() => {
                    setMode("update");
                    setRes(null);
                  }}
                />{" "}
                update with the filled cells
              </label>
              <label>
                <input
                  type="radio"
                  checked={mode === "skip"}
                  onChange={() => {
                    setMode("skip");
                    setRes(null);
                  }}
                />{" "}
                skip
              </label>
            </div>
          )}
          <div className="mt-4">
            <Btn disabled={busy} onClick={() => run(true)}>
              {busy ? "Checking..." : "3. Check file (nothing is saved yet)"}
            </Btn>
          </div>
        </Card>
      )}

      {res && (
        <Card title={imported ? "Import finished" : "Check result"}>
          <div className="mb-3 flex flex-wrap gap-4 text-sm">
            <span className="text-green-700">
              {imported ? "Created" : "Will create"}: <b>{count("created")}</b>
            </span>
            <span className="text-blue-700">
              {imported ? "Updated" : "Will update"}: <b>{count("updated")}</b>
            </span>
            {count("skipped") > 0 && (
              <span className="text-gray-600">
                Skipped: <b>{count("skipped")}</b>
              </span>
            )}
            <span className="text-red-700">
              Rows with errors: <b>{bad.length}</b>
            </span>
          </div>
          {bad.length > 0 && (
            <div className="mb-3 max-h-64 overflow-auto rounded border text-xs">
              <table className="w-full text-left">
                <thead className="sticky top-0 bg-gray-50">
                  <tr>
                    <th className="p-2">File row</th>
                    <th>Problem</th>
                  </tr>
                </thead>
                <tbody>
                  {bad.slice(0, 300).map((b) => (
                    <tr key={b.row} className="border-t">
                      <td className="p-2">{b.row}</td>
                      <td>{b.msg}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!imported ? (
            <div className="flex items-center gap-3">
              <Btn disabled={busy || good === 0} onClick={() => run(false)}>
                {busy ? "Importing..." : `Import ${good} valid row(s)`}
              </Btn>
              {bad.length > 0 && (
                <span className="text-xs text-gray-500">
                  Rows with errors are skipped. Fix them in the file and import
                  again; already imported rows won&apos;t duplicate.
                </span>
              )}
            </div>
          ) : (
            <Btn
              variant="sec"
              onClick={() => {
                setFile(null);
                setRes(null);
                setImported(false);
              }}
            >
              Import another file
            </Btn>
          )}
        </Card>
      )}
    </>
  );
}
