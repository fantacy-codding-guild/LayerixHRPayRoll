"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { Badge, Btn, Card, Msg } from "./ui";

type P = { mfaRequired: boolean; staff: number; withMfa: number; mineOn: boolean };

/** Phase 9: require two-step login for HR, Finance, the owner and holders of sensitive permissions. */
export function MfaPolicyCard() {
  const [p, setP] = useState<P | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () => api<P>("/api/settings/security").then(setP).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  async function set(v: boolean) {
    setErr(""); setBusy(true);
    try { await api("/api/settings/security", "PUT", { mfaRequired: v }); await load(); } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }
  if (!p) return err ? <Msg err={err} /> : null;
  const missing = p.staff - p.withMfa;
  return (
    <Card title="Two-step login for staff">
      <p className="text-sm text-slate-600">
        When required, everyone with HR, Finance or owner access, and anyone whose role lets them see salaries, handle payments, run payroll or change settings, must use an authenticator app code to sign in. Anyone who
        hasn&apos;t set it up yet is taken straight to the set-up page and can&apos;t open anything else until they finish.
      </p>
      <p className="mt-3 text-sm">
        {p.mfaRequired ? <Badge tone="green">Required</Badge> : <Badge tone="slate">Optional</Badge>}
        <span className="ml-2 text-slate-600">{p.withMfa} of {p.staff} staff have it on{missing > 0 ? `; ${missing} will be asked to set it up` : ""}.</span>
      </p>
      {!p.mineOn && <p className="mt-2 text-xs text-amber-700">Sign in with your own two-step code first (Security page) to change this.</p>}
      {err && <Msg err={err} />}
      <div className="mt-4">
        <Btn variant={p.mfaRequired ? "ghost" : "pri"} disabled={busy || !p.mineOn} onClick={() => set(!p.mfaRequired)}>
          {p.mfaRequired ? "Make it optional" : "Require two-step login"}
        </Btn>
      </div>
    </Card>
  );
}
