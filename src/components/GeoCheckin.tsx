"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { Btn, Card, Msg } from "./ui";

type G = { on: boolean; notice: string; v: number; keepDays: number; consent: boolean; consentAt: string | null; sites: string[] };

/** Phase 8.3: check in / out at an office with the phone's location, after agreeing to the notice. */
export function GeoCheckin({ onDone }: { onDone?: () => void }) {
  const [g, setG] = useState<G | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const load = () => api<G>("/api/me/geo").then(setG).catch(() => setG(null));
  useEffect(() => { load(); }, []);
  if (!g?.on) return null;

  async function consent(yes: boolean) {
    setErr(""); setOk(""); setBusy(true);
    try {
      const r = await api<{ consent: boolean; erased?: number }>("/api/me/geo", "POST", { consent: yes, v: g!.v });
      setOk(yes ? (r.consent ? "Thanks. You can check in with your location now." : "The notice changed. Please read it again.") : `Consent withdrawn. ${r.erased ?? 0} day(s) of stored locations were deleted.`);
      await load();
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  function check(dir: "in" | "out") {
    setErr(""); setOk("");
    if (!navigator.geolocation) { setErr("This browser can't share location. Use the app or mark attendance below."); return; }
    setBusy(true);
    navigator.geolocation.getCurrentPosition(async (p) => {
      try {
        const r = await api<{ time: string; site: string; dist: number; already?: boolean }>("/api/attendance/checkin", "POST",
          { dir, lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, ts: Date.now() });
        setOk(r.already ? `You already checked in today at ${r.time ?? ""} (${r.site}).` : `Checked ${dir} at ${r.time}, ${r.site} (${r.dist} m away).`);
        onDone?.();
      } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
    }, (e) => { setBusy(false); setErr(e.code === 1 ? "Location permission was refused. Allow it for this site in the browser settings." : "Couldn't get your location. Try again outside or near a window."); },
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  }

  return (
    <Card className="mb-6" title="Check in at the office" subtitle={g.sites.length ? `Offices: ${g.sites.join(", ")}` : undefined}>
      <Msg err={err} ok={ok} />
      {!g.consent ? (
        <>
          <p className="text-sm leading-relaxed text-slate-700">{g.notice}</p>
          <p className="mt-2 text-sm text-slate-600">Locations are kept for <b>{g.keepDays} days</b>.</p>
          <div className="mt-4"><Btn type="button" disabled={busy} onClick={() => consent(true)}>I agree, use my location at check-in</Btn></div>
        </>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <Btn type="button" disabled={busy} onClick={() => check("in")}>Check in</Btn>
            <Btn type="button" variant="sec" disabled={busy} onClick={() => check("out")}>Check out</Btn>
          </div>
          <p className="mt-3 text-xs text-slate-500">
            Your location is read only when you press a button. Agreed {g.consentAt ? new Date(g.consentAt).toLocaleDateString("en-IN") : ""}.{" "}
            <button type="button" className="underline hover:text-slate-700" disabled={busy} onClick={() => consent(false)}>Withdraw consent and delete my stored locations</button>
          </p>
        </>
      )}
    </Card>
  );
}
