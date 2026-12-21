"use client";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client";
import { Avatar, Badge, Btn, Card, Input, Msg, PageHeader, inputCls } from "@/components/ui";
import type { Any } from "@/lib/useMe";

const roleLabel = { hr: "HR administrator", md: "Management (MD / Owner)" } as const;

export default function Users() {
  const [users, setUsers] = useState<Any[]>([]);
  const [me, setMe] = useState("");
  const [f, setF] = useState({ name: "", email: "", role: "hr" });
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { const j = await api<{ users: Any[]; me: string }>("/api/users"); setUsers(j.users); setMe(j.me); }
    catch (e) { setErr((e as Error).message); }
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- loads data on mount; state is set after the request returns
  useEffect(() => { load(); }, [load]);

  async function add(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(""); setOk("");
    try {
      await api("/api/users", "POST", f);
      setOk(`${f.email} added. They activate the account from the sign-in page with "First time login".`);
      setF({ name: "", email: "", role: "hr" });
      await load();
    } catch (x) { setErr((x as Error).message); }
    setBusy(false);
  }

  async function change(u: Any, role: string) {
    setErr(""); setOk("");
    try { await api(`/api/users/${u._id}`, "PUT", { role }); await load(); } catch (x) { setErr((x as Error).message); }
  }
  async function resetMfa(u: Any) {
    const reason = prompt(`Turn off two-step login for ${u.name}? Only do this if they lost their phone and recovery codes. They will be signed out and can set it up again.\n\nReason (kept in the audit log):`);
    if (reason === null) return;
    setErr(""); setOk("");
    try { await api("/api/auth/mfa/reset", "POST", { uid: u._id, reason }); setOk(`Two-step login turned off for ${u.name}.`); await load(); } catch (x) { setErr((x as Error).message); }
  }
  async function remove(u: Any) {
    const reason = prompt(`Remove ${u.name} (${u.email})? They lose access immediately; their record and history are kept.\n\nReason (kept in the audit log):`);
    if (reason === null) return;
    setErr(""); setOk("");
    try { await api(`/api/users/${u._id}`, "DELETE", { reason }); await load(); } catch (x) { setErr((x as Error).message); }
  }

  return (
    <>
      <PageHeader title="Admin accounts" subtitle="People who can sign in to manage payroll or view the management dashboard." />
      <Msg err={err} ok={ok} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2" flush title={`Accounts (${users.length})`}>
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500">
              <tr><th className="px-5 py-3">Name</th><th>Access</th><th>Status</th><th /></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => (
                <tr key={u._id}>
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-3"><Avatar name={u.name} /><div><p className="font-medium text-slate-900">{u.name}{u._id === me && <span className="ml-2 text-xs font-normal text-slate-400">(you)</span>}</p><p className="text-xs text-slate-500">{u.email}</p></div></div>
                  </td>
                  <td>
                    <select value={u.role} disabled={u._id === me} onChange={(e) => change(u, e.target.value)} className={inputCls + " !w-52 !py-1.5"}>
                      <option value="hr">{roleLabel.hr}</option>
                      <option value="md">{roleLabel.md}</option>
                    </select>
                  </td>
                  <td><Badge tone={u.active ? "green" : "amber"}>{u.active ? "Active" : "Invited"}</Badge>{u.mfa?.on && <span className="ml-1"><Badge tone="sapphire">Two-step</Badge></span>}</td>
                  <td className="space-x-3 px-5 text-right">
                    {u._id !== me && u.mfa?.on && <button onClick={() => resetMfa(u)} className="text-sm font-medium text-slate-600 hover:text-slate-800">Reset two-step</button>}
                    {u._id !== me && <button onClick={() => remove(u)} className="text-sm font-medium text-red-600 hover:text-red-700">Remove</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card title="Add an account" subtitle="They set their own password by email code.">
          <form onSubmit={add} className="space-y-4">
            <Input label="Full name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
            <Input label="Email" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-slate-600">Access level</span>
              <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} className={inputCls}>
                <option value="hr">{roleLabel.hr} - full access</option>
                <option value="md">{roleLabel.md} - dashboard only</option>
              </select>
            </label>
            <Btn disabled={busy} className="w-full">{busy ? "Adding..." : "Add account"}</Btn>
          </form>
        </Card>
      </div>
    </>
  );
}
