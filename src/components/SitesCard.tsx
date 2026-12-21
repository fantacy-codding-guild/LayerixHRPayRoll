"use client";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/client";
import { Badge, Btn, Card, Check, Empty, Msg, inputCls } from "./ui";

type Choice = { scope: string; unitId?: string; name?: string; label: string };
type Site = { _id: string; name: string; lat: number; lng: number; r: number; scope: string; label?: string; bn?: string; ck: string };
type Data = { sites: Site[]; choices: Choice[]; policy: { on: boolean; keepDays: number; maxAcc: number }; canPolicy: boolean };
type Form = { id?: string; name: string; lat: string; lng: string; r: string; choice: string };
const key = (c: { scope: string; unitId?: string; name?: string }) => `${c.scope}:${c.unitId ?? c.name ?? ""}`;
const SCOPE: Record<string, string> = { company: "Everyone", branch: "Branch", dept: "Department", team: "Team", mgr: "Direct reports" };
const blank = (choice = ""): Form => ({ name: "", lat: "", lng: "", r: "150", choice });

/**
 * Phase 8.3: check-in locations. HR and the owner set them for anyone; branch / department managers, team leads and
 * line managers for the people they manage. A small company with no branches just adds company-wide locations.
 */
export function SitesCard() {
  const [d, setD] = useState<Data | null>(null);
  const [f, setF] = useState<Form | null>(null);
  const [pol, setPol] = useState<Data["policy"] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const load = () => api<Data>("/api/attendance/sites").then((x) => { setD(x); setPol(x.policy); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const choiceOf = useMemo(() => new Map((d?.choices ?? []).map((c) => [key(c), c])), [d]);

  if (!d) return <Card title="Check-in locations"><Msg err={err} /></Card>;

  function here() {
    setErr("");
    navigator.geolocation?.getCurrentPosition((p) => setF((x) => x && { ...x, lat: p.coords.latitude.toFixed(6), lng: p.coords.longitude.toFixed(6) }),
      () => setErr("Couldn't read this device's location. Paste the coordinates from Google Maps instead (right-click the place, then click the numbers)."),
      { enableHighAccuracy: true, timeout: 15000 });
  }
  function pasteCoords(v: string) {
    const m = v.match(/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/); // "12.9716, 77.5946" as Google Maps copies it
    if (m) setF((x) => x && { ...x, lat: m[1], lng: m[2] });
    else setF((x) => x && { ...x, lat: v });
  }
  async function save() {
    if (!f) return;
    const c = choiceOf.get(f.choice);
    if (!c) { setErr("Choose who checks in here"); return; }
    setErr(""); setOk(""); setBusy(true);
    try {
      const b = { name: f.name, lat: Number(f.lat), lng: Number(f.lng), r: Math.round(Number(f.r)), scope: c.scope, unitId: c.unitId, unitName: c.name };
      if (f.id) await api(`/api/attendance/sites/${f.id}`, "PUT", b); else await api("/api/attendance/sites", "POST", b);
      setOk(`${f.name} saved.`); setF(null); await load();
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  async function remove(x: Site) {
    if (!confirm(`Remove ${x.name}? People who check in there will need another location.`)) return;
    setErr(""); setOk("");
    try { await api(`/api/attendance/sites/${x._id}`, "DELETE"); setOk(`${x.name} removed.`); await load(); } catch (e) { setErr((e as Error).message); }
  }
  async function savePolicy() {
    if (!pol) return;
    setErr(""); setOk(""); setBusy(true);
    try { await api("/api/settings/geo", "PUT", { on: pol.on, keepDays: Number(pol.keepDays), maxAcc: Number(pol.maxAcc) }); setOk("GPS check-in settings saved."); await load(); }
    catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  const edit = (x: Site) => setF({ id: x._id, name: x.name, lat: String(x.lat), lng: String(x.lng), r: String(x.r), choice: choiceOf.has(x.ck) ? x.ck : "" });

  return (
    <Card title="Check-in locations" subtitle="Where people may check in with their phone, and how close they must be. You can set locations for the people you manage.">
      <Msg err={err} ok={ok} />
      {!d.policy.on && <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">GPS check-in is off for the company{d.canPolicy ? ": turn it on below once your locations are in." : ". HR turns it on; you can add locations now."}</p>}

      {d.sites.length ? (
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
          {d.sites.map((x) => (
            <li key={x._id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
              <span className="min-w-0 flex-1">
                <span className="font-medium text-slate-900">{x.name}</span>
                <span className="block text-xs text-slate-500">{x.lat.toFixed(5)}, {x.lng.toFixed(5)} · radius {x.r} m{x.bn ? ` · set by ${x.bn}` : ""}</span>
              </span>
              <Badge tone={x.scope === "company" ? "green" : "slate"}>{SCOPE[x.scope]}{x.scope !== "company" && x.scope !== "mgr" && x.label ? `: ${x.label}` : ""}</Badge>
              <Btn type="button" variant="ghost" onClick={() => edit(x)}>Edit</Btn>
              <Btn type="button" variant="ghost" onClick={() => remove(x)}>Remove</Btn>
            </li>
          ))}
        </ul>
      ) : !f && <Empty title="No locations yet" text="Add your office, a site or a client location. One is enough for a small company." />}

      {f ? (
        <div className="mt-4 rounded-lg border border-brand-100 bg-brand-50/40 p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm text-slate-700">Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Head office, Warehouse, Client site" maxLength={60} className={`${inputCls} mt-1`} /></label>
            <label className="text-sm text-slate-700">Who checks in here
              <select value={f.choice} onChange={(e) => setF({ ...f, choice: e.target.value })} className={`${inputCls} mt-1`}>
                <option value="">Choose...</option>
                {d.choices.map((c) => <option key={key(c)} value={key(c)}>{c.label}</option>)}
              </select>
            </label>
            <label className="text-sm text-slate-700">Latitude (or paste &quot;lat, long&quot; from Google Maps)<input value={f.lat} inputMode="decimal" onChange={(e) => pasteCoords(e.target.value)} className={`${inputCls} mt-1`} /></label>
            <label className="text-sm text-slate-700">Longitude<input value={f.lng} inputMode="decimal" onChange={(e) => setF({ ...f, lng: e.target.value })} className={`${inputCls} mt-1`} /></label>
            <label className="text-sm text-slate-700">Radius: {f.r} m
              <input type="range" min={30} max={1000} step={10} value={Number(f.r) || 150} onChange={(e) => setF({ ...f, r: e.target.value })} className="mt-2 w-full accent-brand-600" />
              <span className="block text-xs text-slate-500">How close people must be. 100 to 200 m suits an office building; more for a campus or a site.</span>
            </label>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Btn type="button" variant="sec" onClick={here}>Use my current location</Btn>
            <Btn type="button" disabled={busy || f.name.trim().length < 2 || !f.lat || !f.lng || !f.choice} onClick={save}>{f.id ? "Save changes" : "Add location"}</Btn>
            <Btn type="button" variant="ghost" onClick={() => setF(null)}>Cancel</Btn>
          </div>
        </div>
      ) : (
        <div className="mt-4"><Btn type="button" variant="sec" onClick={() => setF(blank(d.choices.length === 1 ? key(d.choices[0]) : ""))}>Add location</Btn></div>
      )}

      {d.canPolicy && pol && (
        <div className="mt-6 border-t border-slate-100 pt-5">
          <p className="mb-3 text-sm font-medium text-slate-800">Company GPS policy (HR)</p>
          <Check label="Employees can check in with their phone's location" checked={pol.on} onChange={(e) => setPol({ ...pol, on: e.target.checked })} />
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <label className="block text-sm text-slate-700">Keep locations for (days)
              <input type="number" min={7} max={365} value={pol.keepDays} onChange={(e) => setPol({ ...pol, keepDays: Number(e.target.value) })} className={`${inputCls} mt-1`} />
              <span className="mt-1 block text-xs text-slate-500">Then the coordinates are deleted; the location name and times stay as attendance.</span>
            </label>
            <label className="block text-sm text-slate-700">Least accuracy accepted (metres)
              <input type="number" min={20} max={500} value={pol.maxAcc} onChange={(e) => setPol({ ...pol, maxAcc: Number(e.target.value) })} className={`${inputCls} mt-1`} />
              <span className="mt-1 block text-xs text-slate-500">Rougher fixes are refused. 100 m suits most phones.</span>
            </label>
          </div>
          <div className="mt-3"><Btn type="button" disabled={busy} onClick={savePolicy}>Save GPS policy</Btn></div>
        </div>
      )}
    </Card>
  );
}
