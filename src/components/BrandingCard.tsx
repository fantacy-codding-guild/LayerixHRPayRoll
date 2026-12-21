"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import { Btn, Card, Msg } from "./ui";

type B = { name: string; color: string; custom: boolean; logo: string | null };
const DEFAULT = "#005F6A";
const HEX = /^#[0-9a-f]{6}$/i;

// white-text contrast, same formula as the server (lib/brand.ts)
function contrast(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const l = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 1.05 / (0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2] + 0.05);
}

/** Phase 7.5: the logo and accent colour on payslips, emails and the sidebar. */
export function BrandingCard() {
  const [b, setB] = useState<B | null>(null);
  const [color, setColor] = useState(DEFAULT);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const file = useRef<HTMLInputElement>(null);

  const load = () => api<B>("/api/company/brand").then((x) => { setB(x); setColor(x.color); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);

  async function run(fn: () => Promise<unknown>, done: string) {
    setErr(""); setOk(""); setBusy(true);
    try { await fn(); await load(); setOk(done); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  async function upload(f: File) {
    if (f.size > 300 * 1024) { setErr("The logo must be 300 KB or smaller"); return; }
    const fd = new FormData();
    fd.append("file", f);
    await run(async () => {
      const r = await fetch("/api/company/brand", { method: "POST", body: fd });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Upload failed");
    }, "Logo saved. New payslips and the sidebar use it (reload the page to see the sidebar change).");
    if (file.current) file.current.value = "";
  }

  const valid = HEX.test(color);
  const low = valid && contrast(color) < 4.5;
  return (
    <Card title="Branding" subtitle="Your logo and colour on payslips, emails and this portal's sidebar.">
      <Msg err={err} ok={ok} />
      <div className="grid gap-6 md:grid-cols-2">
        <div>
          <p className="mb-2 text-sm font-medium text-slate-700">Logo</p>
          <div className="flex h-24 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {b?.logo ? <img src={b.logo} alt={`${b.name} logo`} className="max-h-full max-w-full object-contain" /> : <span className="text-sm text-slate-400">No logo yet</span>}
          </div>
          <p className="mt-2 text-xs text-slate-500">PNG or JPEG, up to 300 KB. A wide logo on a white or transparent background prints best.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <input ref={file} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
            <Btn type="button" disabled={busy} onClick={() => file.current?.click()}>{b?.logo ? "Replace logo" : "Upload logo"}</Btn>
            {b?.logo && <Btn type="button" variant="ghost" disabled={busy} onClick={() => run(() => api("/api/company/brand", "DELETE"), "Logo removed.")}>Remove</Btn>}
          </div>
        </div>
        <div>
          <p className="mb-2 text-sm font-medium text-slate-700">Accent colour</p>
          <div className="flex items-center gap-3">
            <input type="color" aria-label="Accent colour" value={valid ? color : DEFAULT} onChange={(e) => setColor(e.target.value.toUpperCase())} className="h-10 w-14 cursor-pointer rounded border border-slate-300 bg-white p-1" />
            <input value={color} onChange={(e) => setColor(e.target.value.trim())} maxLength={7} aria-label="Colour code" className="w-28 rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm uppercase focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20" />
          </div>
          <div className="mt-3 flex items-center gap-3">
            <span className="rounded-lg px-4 py-2 text-sm font-semibold text-white" style={{ background: valid ? color : DEFAULT }}>Email button</span>
            <span className="rounded px-3 py-1 text-xs font-semibold text-slate-800" style={{ background: valid ? mix(color) : mix(DEFAULT) }}>PAYSLIP BAND</span>
          </div>
          {!valid && <p className="mt-2 text-xs text-red-600">Use a colour code like #005F6A.</p>}
          {low && <p className="mt-2 text-xs text-amber-700">White text on this colour is hard to read{contrast(color) < 3 ? ", so it can't be saved. Pick a darker shade." : ". A darker shade reads better."}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Btn type="button" disabled={busy || !valid || contrast(color) < 3 || color.toUpperCase() === b?.color.toUpperCase()} onClick={() => run(() => api("/api/company/brand", "PUT", { color }), "Colour saved.")}>Save colour</Btn>
            {b?.custom && <Btn type="button" variant="ghost" disabled={busy} onClick={() => run(() => api("/api/company/brand", "PUT", { color: null }), "Back to the default colour.")}>Use default</Btn>}
          </div>
        </div>
      </div>
    </Card>
  );
}

// the payslip's shaded band: the colour mixed 90% with white, as lib/pdf.ts does
function mix(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (255 - v) * 0.9));
  return `rgb(${c.join(",")})`;
}
