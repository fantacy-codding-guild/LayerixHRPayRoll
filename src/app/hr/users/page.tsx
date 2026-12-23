"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client";
import { Avatar, Badge, Card, Empty, Msg, PageHeader, btnCls, inputCls } from "@/components/ui";
import type { Any } from "@/lib/useMe";

const roleLabel = { hr: "Company HR", fin: "Finance", md: "MD / Director" } as const;

export default function Users() {
  const [users, setUsers] = useState<Any[]>([]);
  const [me, setMe] = useState("");
  const [staff, setStaff] = useState<Any[]>([]);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");

  const load = useCallback(async () => {
    try { const j = await api<{ users: Any[]; staff: Any[]; me: string }>("/api/users"); setUsers(j.users); setStaff(j.staff); setMe(j.me); }
    catch (e) { setErr((e as Error).message); }
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- loads data on mount; state is set after the request returns
  useEffect(() => { load(); }, [load]);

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
      <PageHeader title="Admin accounts" subtitle="Who can see salaries, run payroll or release payments."
        actions={<Link href="/hr/employees/new" className={btnCls("pri")}>Add HR, Finance or MD</Link>} />
      <Msg err={err} ok={ok} />
      <div className="space-y-6">
        <Card flush title={`Login-only accounts (${users.length})`} subtitle="Not on the payroll: no payslips, leave or attendance. Choose Add employee details if they should have them.">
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
                      <option value="hr">{u.role === "hr" && u.bscope?.length ? `Branch HR (${u.bscope.join(", ")})` : roleLabel.hr}</option>
                      <option value="fin">{roleLabel.fin}</option>
                      <option value="md">{roleLabel.md}</option>
                    </select>
                  </td>
                  <td><Badge tone={u.active ? "green" : "amber"}>{u.active ? "Active" : "Invited"}</Badge>{u.mfa?.on && <span className="ml-1"><Badge tone="sapphire">Two-step</Badge></span>}</td>
                  <td className="space-x-3 px-5 text-right">
                    {u._id !== me && <Link href={`/hr/employees/new?account=${u._id}`} className="text-sm font-medium text-brand-700 hover:text-brand-800">Add employee details</Link>}
                    {u._id !== me && u.mfa?.on && <button onClick={() => resetMfa(u)} className="text-sm font-medium text-slate-600 hover:text-slate-800">Reset two-step</button>}
                    {u._id !== me && <button onClick={() => remove(u)} className="text-sm font-medium text-red-600 hover:text-red-700">Remove</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card flush title={`Employees with office access (${staff.length})`} subtitle="On the payroll, and also HR, Finance or MD. Change their role on their employee page.">
          {staff.length ? (
            <ul className="divide-y divide-slate-100">
              {staff.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                  <div className="flex items-center gap-3"><Avatar name={x.name} /><div><p className="text-sm font-medium text-slate-900">{x.name}{x.id === me && <span className="ml-2 text-xs font-normal text-slate-400">(you)</span>}</p><p className="text-xs text-slate-500">{x.email}</p></div></div>
                  <div className="flex flex-wrap items-center gap-3"><span className="text-sm text-slate-700">{x.roles.join("; ")}</span><Badge tone={x.active ? "green" : "amber"}>{x.active ? "Active" : "Invited"}</Badge>{x.mfa && <Badge tone="sapphire">Two-step</Badge>}
                    <Link href={`/hr/employees/${x.id}`} className="text-sm font-medium text-brand-700 hover:text-brand-800">Open</Link></div>
                </li>
              ))}
            </ul>
          ) : <Empty title="None yet" text="Choose HR, Finance or MD on the Add employee page." />}
        </Card>
      </div>
    </>
  );
}
