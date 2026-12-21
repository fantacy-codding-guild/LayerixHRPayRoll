"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { Badge, Btn, Card, Check, Empty, Msg, PageHeader, inputCls } from "@/components/ui";

type Site = { name: string; lat: number | string; lng: number | string; r: number | string };
type Geo = { on: boolean; keepDays: number; maxAcc: number; sites: Site[] };
type Key = { _id: string; name: string; pre: string; bn?: string; at: string; last?: string; n: number };
type Bio = { keys: Key[]; week: Record<string, number>; unknownCodes: string[] };
const day = (d?: string) => (d ? new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "never");

function GeoSettings() {
  const [g, setG] = useState<Geo | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  useEffect(() => { api<Geo>("/api/settings/geo").then(setG).catch((e) => setErr(e.message)); }, []);
  if (!g) return <Card title="GPS check-in"><Msg err={err} /></Card>;
  const set = (p: Partial<Geo>) => setG({ ...g, ...p });
  const setSite = (i: number, p: Partial<Site>) => set({ sites: g.sites.map((s, j) => (j === i ? { ...s, ...p } : s)) });
  function here(i: number) {
    setErr("");
    navigator.geolocation?.getCurrentPosition((p) => setSite(i, { lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6) }),
      () => setErr("Couldn't read this computer's location. Paste the office's coordinates from Google Maps instead."), { enableHighAccuracy: true, timeout: 15000 });
  }
  async function save() {
    setErr(""); setOk(""); setBusy(true);
    try {
      const sites = g!.sites.map((s) => ({ name: s.name, lat: Number(s.lat), lng: Number(s.lng), r: Math.round(Number(s.r)) }));
      setG(await api<Geo>("/api/settings/geo", "PUT", { on: g!.on, keepDays: Number(g!.keepDays), maxAcc: Number(g!.maxAcc), sites }));
      setOk("Saved.");
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  return (
    <Card title="GPS check-in" subtitle="Employees check in from their phone when they are at an office. They must first agree to a location notice; the location is read only at that moment.">
      <Msg err={err} ok={ok} />
      <Check label="Employees can check in with their phone's location" checked={g.on} onChange={(e) => set({ on: e.target.checked })} />
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="block text-sm text-slate-700">Keep locations for (days)
          <input type="number" min={7} max={365} value={g.keepDays} onChange={(e) => set({ keepDays: Number(e.target.value) })} className={`${inputCls} mt-1`} />
          <span className="mt-1 block text-xs text-slate-500">Then the coordinates are deleted; the office name and times stay as attendance.</span>
        </label>
        <label className="block text-sm text-slate-700">Least accuracy accepted (metres)
          <input type="number" min={20} max={500} value={g.maxAcc} onChange={(e) => set({ maxAcc: Number(e.target.value) })} className={`${inputCls} mt-1`} />
          <span className="mt-1 block text-xs text-slate-500">Fixes rougher than this are refused. 100 m suits most phones.</span>
        </label>
      </div>
      <p className="mb-2 mt-6 text-sm font-medium text-slate-800">Offices</p>
      {!g.sites.length && <p className="text-sm text-slate-500">No offices yet.</p>}
      <div className="space-y-3">
        {g.sites.map((s, i) => (
          <div key={i} className="grid items-end gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-[1.4fr_1fr_1fr_0.7fr_auto]">
            <label className="text-xs text-slate-600">Name<input value={s.name} onChange={(e) => setSite(i, { name: e.target.value })} className={`${inputCls} mt-1`} /></label>
            <label className="text-xs text-slate-600">Latitude<input value={s.lat} inputMode="decimal" onChange={(e) => setSite(i, { lat: e.target.value })} className={`${inputCls} mt-1`} /></label>
            <label className="text-xs text-slate-600">Longitude<input value={s.lng} inputMode="decimal" onChange={(e) => setSite(i, { lng: e.target.value })} className={`${inputCls} mt-1`} /></label>
            <label className="text-xs text-slate-600">Radius (m)<input value={s.r} inputMode="numeric" onChange={(e) => setSite(i, { r: e.target.value })} className={`${inputCls} mt-1`} /></label>
            <div className="flex gap-1">
              <Btn type="button" variant="ghost" onClick={() => here(i)} title="Use this computer's location">Here</Btn>
              <Btn type="button" variant="ghost" onClick={() => set({ sites: g.sites.filter((_, j) => j !== i) })}>Remove</Btn>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Btn type="button" variant="sec" onClick={() => set({ sites: [...g.sites, { name: "", lat: "", lng: "", r: 150 }] })}>Add office</Btn>
        <Btn type="button" disabled={busy} onClick={save}>Save GPS settings</Btn>
      </div>
    </Card>
  );
}

function BioKeys() {
  const [b, setB] = useState<Bio | null>(null);
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState<{ name: string; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const load = () => api<Bio>("/api/settings/biometric").then(setB).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  async function create() {
    setErr(""); setBusy(true);
    try { const r = await api<{ key: string }>("/api/settings/biometric", "POST", { name }); setFresh({ name, key: r.key }); setName(""); await load(); }
    catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  async function revoke(k: Key) {
    if (!confirm(`Revoke the key for ${k.name}? That device stops sending attendance until it gets a new key.`)) return;
    setErr("");
    try { await api(`/api/settings/biometric?id=${k._id}`, "DELETE"); await load(); } catch (x) { setErr((x as Error).message); }
  }
  const w = b?.week ?? {};
  return (
    <Card title="Biometric devices" subtitle="Fingerprint or face devices (eSSL, ZKTeco, Realtime and others) send punches through their cloud or push service. First punch of the day is the in time, last punch the out time.">
      <Msg err={err} />
      {fresh && (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">Key for {fresh.name}: copy it now, it won&apos;t be shown again.</p>
          <code className="mt-2 block break-all rounded bg-white px-2 py-1.5 font-mono text-xs text-slate-800">{fresh.key}</code>
          <p className="mt-2 text-xs">Device setup: send <code>POST {typeof window !== "undefined" ? window.location.origin : ""}/api/biometric/events</code> with header <code>x-api-key</code> and body <code>{`{"events":[{"id":"<device event id>","code":"<user number>","ts":"<ISO time>"}]}`}</code>.</p>
          <div className="mt-2"><Btn type="button" variant="ghost" onClick={() => { navigator.clipboard?.writeText(fresh.key); }}>Copy key</Btn><Btn type="button" variant="ghost" onClick={() => setFresh(null)}>Done</Btn></div>
        </div>
      )}
      <div className="mb-4 flex flex-wrap items-end gap-2">
        <label className="text-sm text-slate-700">New device<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Bengaluru main gate" maxLength={60} className={`${inputCls} mt-1 w-64`} /></label>
        <Btn type="button" disabled={busy || name.trim().length < 2} onClick={create}>Create key</Btn>
      </div>
      {b && !b.keys.length ? <Empty title="No devices yet" text="Create a key for each device or gateway." /> : (
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
          {(b?.keys ?? []).map((k) => (
            <li key={k._id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
              <span className="min-w-0 flex-1"><span className="font-medium text-slate-900">{k.name}</span> <span className="font-mono text-xs text-slate-500">{k.pre}...</span></span>
              <span className="text-xs text-slate-500">last punch {day(k.last)} · {k.n} accepted</span>
              <Btn type="button" variant="ghost" onClick={() => revoke(k)}>Revoke</Btn>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex flex-wrap gap-2 text-xs">
        <Badge tone="green">{w.ok ?? 0} punches this week</Badge>
        {!!w.unknown && <Badge tone="amber">{w.unknown} from unknown numbers</Badge>}
        {!!w.rejected && <Badge tone="red">{w.rejected} refused (too old or future time)</Badge>}
      </div>
      {!!b?.unknownCodes.length && <p className="mt-2 text-xs text-slate-600">Device numbers with no employee: {b.unknownCodes.join(", ")}. Set each person&apos;s <i>Biometric device number</i> on their employee record (or use their employee ID on the device).</p>}
    </Card>
  );
}

export default function Page() {
  return (
    <>
      <PageHeader title="Attendance devices and GPS" subtitle="Other ways attendance is marked: phone check-in at an office, and biometric devices." />
      <div className="space-y-8"><GeoSettings /><BioKeys /></div>
    </>
  );
}
