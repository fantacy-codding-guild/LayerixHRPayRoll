"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { Badge, Btn, Card, Msg } from "./ui";

type D = { _id: string; name: string; platform?: string; created: string; last?: string; push: boolean; current: boolean };
const when = (d?: string) => (d ? new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "-");

/** Phase 8.1: phones signed in to the mobile app; sign out a lost one. */
export function DevicesCard() {
  const [rows, setRows] = useState<D[] | null>(null);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const load = () => api<{ rows: D[] }>("/api/me/devices").then((r) => setRows(r.rows)).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  async function out(d: D) {
    setErr(""); setOk("");
    try { await api(`/api/me/devices/${d._id}`, "DELETE"); setOk(`${d.name} is signed out. It stops working within seconds.`); await load(); }
    catch (x) { setErr((x as Error).message); }
  }
  return (
    <Card title="Signed-in phones" subtitle="The mobile app on these phones can open your account. Sign out any you don't recognise or have lost.">
      <Msg err={err} ok={ok} />
      {rows && !rows.length && <p className="text-sm text-slate-500">No phones are signed in.</p>}
      <ul className="divide-y divide-slate-100">
        {(rows ?? []).map((d) => (
          <li key={d._id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
            <span className="min-w-0 flex-1">
              <span className="font-medium text-slate-900">{d.name}</span>{d.platform ? <span className="text-slate-500"> · {d.platform}</span> : null}
              <span className="block text-xs text-slate-500">Signed in {when(d.created)} · last used {when(d.last)}</span>
            </span>
            {d.current && <Badge tone="green">This phone</Badge>}
            {d.push && <Badge tone="slate">Notifications on</Badge>}
            <Btn type="button" variant="ghost" onClick={() => out(d)}>Sign out</Btn>
          </li>
        ))}
      </ul>
    </Card>
  );
}
