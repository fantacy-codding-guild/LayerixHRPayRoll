"use client";
import { FormEvent, ReactNode, useMemo, useState } from "react";
import { api } from "@/lib/client";
import { Badge, Btn, Card, Check, Empty, Input, Msg, PageHeader, inputCls } from "@/components/ui";
import { useApi, useSubmit, type Any } from "@/components/hooks";
import { PT_STATES, stateOf } from "@/lib/ptrules";

const TABS = ["Branches", "Departments", "Teams", "Roles", "Role assignments"] as const;
type Tab = (typeof TABS)[number];

function Select({ label, value, onChange, children, hint }: { label: string; value: string; onChange: (v: string) => void; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-medium text-slate-600">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}>{children}</select>
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}
const Th = ({ children }: { children?: ReactNode }) => <th className="px-5 py-3 font-semibold">{children}</th>;
const Td = ({ children, className = "" }: { children?: ReactNode; className?: string }) => <td className={`px-5 py-3 ${className}`}>{children}</td>;

export default function OrgPage() {
  const { data: o, err, reload } = useApi<Any>("/api/org");
  const [tab, setTab] = useState<Tab>("Branches");
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const { run, busy } = useSubmit();

  const send = (method: string, url: string, b: unknown, done: string, after?: () => void) => run(async () => {
    setMsg({ err: "", ok: "" });
    try { await api(url, method, b); setMsg({ err: "", ok: done }); after?.(); reload(); }
    catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });

  if (!o) return <Msg err={err} />;
  const name = (list: Any[], id?: string | null) => list.find((x) => x._id === id || x.id === id)?.name ?? "";
  const ctx = { o, busy, send, name, reload };
  const visible = TABS.filter((t) => (t === "Roles" || t === "Role assignments" ? o.canRoles : o.canOrg));

  return (
    <>
      <PageHeader title="Organisation and roles" subtitle="The one list of branches, departments and teams, who heads them, and what each role may do." />
      <div className="mb-4 flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
        {visible.map((t) => <button key={t} onClick={() => { setTab(t); setMsg({ err: "", ok: "" }); }} className={`rounded-md px-3 py-1.5 text-sm font-medium ${tab === t ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>{t}</button>)}
      </div>
      <Msg err={msg.err} ok={msg.ok} />
      {tab === "Branches" && <Branches {...ctx} />}
      {tab === "Departments" && <Departments {...ctx} />}
      {tab === "Teams" && <Teams {...ctx} />}
      {tab === "Roles" && <Roles {...ctx} />}
      {tab === "Role assignments" && <Assignments {...ctx} />}
    </>
  );
}

type Ctx = { o: Any; reload: () => void; busy: boolean; send: (m: string, url: string, b: unknown, done: string, after?: () => void) => void; name: (l: Any[], id?: string | null) => string };

/** Pick the head of a unit. Someone who isn't in the list yet can be added here with the four details a login needs. */
function PersonSelect({ o, label, value, onChange, hint, reload }: { o: Any; label: string; value: string; onChange: (v: string) => void; hint?: string; reload: () => void }) {
  const [open, setOpen] = useState(false);
  const [n, setN] = useState({ name: "", email: "", eid: "", doj: "" });
  const [err, setErr] = useState("");
  const { run, busy } = useSubmit();
  const add = () => run(async () => {
    setErr("");
    try {
      const j = await api<Any>("/api/employees", "POST", n);
      reload(); onChange(j.id); setOpen(false); setN({ name: "", email: "", eid: "", doj: "" });
    } catch (x) { setErr((x as Error).message); }
  });
  const ready = n.name.trim().length > 1 && n.email && n.eid && n.doj;
  return (
    <div>
      <Select label={label} value={open ? "+" : value} onChange={(v) => { if (v === "+") setOpen(true); else { setOpen(false); onChange(v); } }} hint={hint}>
        <option value="">Not set</option>
        <option value="+">+ Add a new person…</option>
        {o.people.map((p: Any) => <option key={p.id} value={p.id}>{p.name}{p.eid ? ` (${p.eid})` : ""}</option>)}
      </Select>
      {open && (
        <div className="mt-2 space-y-3 rounded-lg border border-brand-200 bg-brand-50/40 p-3">
          <Input label="Full name" value={n.name} onChange={(e) => setN({ ...n, name: e.target.value })} />
          <Input label="Email (their login)" type="email" value={n.email} onChange={(e) => setN({ ...n, email: e.target.value })} />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Employee ID" value={n.eid} onChange={(e) => setN({ ...n, eid: e.target.value })} />
            <Input label="Joined on" type="date" value={n.doj} onChange={(e) => setN({ ...n, doj: e.target.value })} />
          </div>
          {err && <p className="text-xs text-red-600">{err}</p>}
          <div className="flex gap-2"><Btn type="button" disabled={busy || !ready} onClick={add}>{busy ? "Adding…" : "Add and select"}</Btn><Btn type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Btn></div>
          <p className="text-xs text-slate-500">Salary, bank and other details can be filled in later on their employee page.</p>
        </div>
      )}
    </div>
  );
}

function Active({ on }: { on: boolean }) { return <Badge tone={on ? "green" : "slate"}>{on ? "Active" : "Inactive"}</Badge>; }

// ---------------- branches ----------------
const B0 = { name: "", code: "", state: "", address: "", pincode: "", isMain: false, head: "", active: true };
function Branches({ o, busy, send, name, reload }: Ctx) {
  const [f, setF] = useState<Any>(B0);
  const [id, setId] = useState("");
  const reset = () => { setF(B0); setId(""); };
  const submit = (e: FormEvent) => { e.preventDefault(); send(id ? "PUT" : "POST", id ? `/api/org/branches/${id}` : "/api/org/branches", f, id ? "Branch saved." : "Branch added.", reset); };
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card className="lg:col-span-2" flush title={`Branches (${o.branches.length})`} subtitle="Exactly one branch is the main branch. Its head oversees the whole company.">
        {o.branches.length ? (
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500"><tr><Th>Branch</Th><Th>Head</Th><Th>People</Th><Th>Status</Th><Th /></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {o.branches.map((b: Any) => (
                <tr key={b._id}>
                  <Td><span className="font-medium text-slate-900">{b.name}</span> {b.isMain && <Badge tone="gold">Main</Badge>}<p className="text-xs text-slate-500">{[b.code, b.state].filter(Boolean).join(" · ")}</p></Td>
                  <Td>{name(o.people, b.head) || <span className="text-slate-400">Not set</span>}</Td>
                  <Td>{b.people}</Td>
                  <Td><Active on={b.active} /></Td>
                  <Td className="text-right"><button onClick={() => { setId(b._id); setF({ ...B0, ...b, head: b.head ?? "" }); }} className="text-sm font-medium text-brand-700 hover:text-brand-800">Edit</button></Td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty title="No branches yet" text="Add your first branch and mark it as the main branch." />}
      </Card>
      <Card title={id ? "Edit branch" : "Add a branch"}>
        <form onSubmit={submit} className="space-y-4">
          <Input label="Name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} hint={id ? "Renaming updates every employee in this branch." : undefined} />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Code" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} />
            <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">State</span>
              <select required className={inputCls} value={stateOf(f.state)?.name ?? f.state} onChange={(e) => setF({ ...f, state: e.target.value })}>
                <option value="">Choose…</option>
                {f.state && !stateOf(f.state) && <option value={f.state}>{f.state} (not recognised)</option>}
                {[...PT_STATES].sort((a, b) => a.name.localeCompare(b.name)).map((s) => <option key={s.code} value={s.name}>{s.name}</option>)}
              </select>
              <span className="mt-1 block text-xs text-slate-500">Professional tax follows the branch&apos;s state</span>
            </label>
          </div>
          <Input label="Address" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
          <Input label="PIN code" value={f.pincode} onChange={(e) => setF({ ...f, pincode: e.target.value })} />
          <PersonSelect o={o} reload={reload} label="Branch head (manager / TL)" value={f.head} onChange={(v) => setF({ ...f, head: v })} hint="Gets the Branch Manager role for this branch automatically." />
          <Check label="Main branch" checked={f.isMain} onChange={(e) => setF({ ...f, isMain: e.target.checked })} />
          {id && <Check label="Active" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />}
          <div className="flex gap-2">
            <Btn disabled={busy} className="flex-1">{id ? "Save branch" : "Add branch"}</Btn>
            {id && <Btn type="button" variant="sec" onClick={reset}>Cancel</Btn>}
          </div>
          {id && <button type="button" onClick={() => confirm(`Delete ${f.name}? Only possible when nobody was ever in it.`) && send("DELETE", `/api/org/branches/${id}`, undefined, "Branch deleted.", reset)} className="text-xs font-medium text-red-600">Delete branch</button>}
        </form>
      </Card>
    </div>
  );
}

// ---------------- departments ----------------
const D0 = { name: "", code: "", branchId: "", head: "", active: true };
function Departments({ o, busy, send, name, reload }: Ctx) {
  const [f, setF] = useState<Any>(D0);
  const [id, setId] = useState("");
  const reset = () => { setF(D0); setId(""); };
  const submit = (e: FormEvent) => { e.preventDefault(); send(id ? "PUT" : "POST", id ? `/api/org/departments/${id}` : "/api/org/departments", f, id ? "Department saved." : "Department added.", reset); };
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card className="lg:col-span-2" flush title={`Departments (${o.departments.length})`}>
        {o.departments.length ? (
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500"><tr><Th>Department</Th><Th>Branch</Th><Th>Head</Th><Th>People</Th><Th>Status</Th><Th /></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {o.departments.map((d: Any) => (
                <tr key={d._id}>
                  <Td><span className="font-medium text-slate-900">{d.name}</span>{d.code && <p className="text-xs text-slate-500">{d.code}</p>}</Td>
                  <Td>{name(o.branches, d.branchId) || <span className="text-slate-400">All branches</span>}</Td>
                  <Td>{name(o.people, d.head) || <span className="text-slate-400">Not set</span>}</Td>
                  <Td>{d.people}</Td>
                  <Td><Active on={d.active} /></Td>
                  <Td className="text-right"><button onClick={() => { setId(d._id); setF({ ...D0, ...d, branchId: d.branchId ?? "", head: d.head ?? "" }); }} className="text-sm font-medium text-brand-700 hover:text-brand-800">Edit</button></Td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty title="No departments yet" />}
      </Card>
      <Card title={id ? "Edit department" : "Add a department"}>
        <form onSubmit={submit} className="space-y-4">
          <Input label="Name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <Input label="Code" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} />
          <Select label="Branch" value={f.branchId} onChange={(v) => setF({ ...f, branchId: v })} hint="Leave as all branches for a company-wide department.">
            <option value="">All branches</option>
            {o.branches.filter((b: Any) => b.active).map((b: Any) => <option key={b._id} value={b._id}>{b.name}</option>)}
          </Select>
          <PersonSelect o={o} reload={reload} label="Department head (manager)" value={f.head} onChange={(v) => setF({ ...f, head: v })} hint="Gets the Department Manager role for this department." />
          {id && <Check label="Active" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />}
          <div className="flex gap-2">
            <Btn disabled={busy} className="flex-1">{id ? "Save department" : "Add department"}</Btn>
            {id && <Btn type="button" variant="sec" onClick={reset}>Cancel</Btn>}
          </div>
          {id && <button type="button" onClick={() => confirm(`Delete ${f.name}?`) && send("DELETE", `/api/org/departments/${id}`, undefined, "Department deleted.", reset)} className="text-xs font-medium text-red-600">Delete department</button>}
        </form>
      </Card>
    </div>
  );
}

// ---------------- teams ----------------
const T0 = { name: "", deptId: "", lead: "", active: true, members: [] as string[] };
function Teams({ o, busy, send, name, reload }: Ctx) {
  const [f, setF] = useState<Any>(T0);
  const [id, setId] = useState("");
  const [q, setQ] = useState("");
  const reset = () => { setF(T0); setId(""); setQ(""); };
  const emps = useMemo(() => o.people.filter((p: Any) => p.role === "emp"), [o.people]);
  const shown = emps.filter((p: Any) => !q || `${p.name} ${p.eid ?? ""}`.toLowerCase().includes(q.toLowerCase())).slice(0, 200);
  const toggle = (pid: string) => setF({ ...f, members: f.members.includes(pid) ? f.members.filter((x: string) => x !== pid) : [...f.members, pid] });
  const submit = (e: FormEvent) => { e.preventDefault(); send(id ? "PUT" : "POST", id ? `/api/org/teams/${id}` : "/api/org/teams", f, id ? "Team saved." : "Team added.", reset); };
  const depts = o.departments.filter((d: Any) => d.active);
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card className="lg:col-span-2" flush title={`Teams (${o.teams.length})`} subtitle="A team sits inside a department and has a team lead.">
        {o.teams.length ? (
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500"><tr><Th>Team</Th><Th>Department</Th><Th>Team lead</Th><Th>Members</Th><Th /></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {o.teams.map((t: Any) => (
                <tr key={t._id}>
                  <Td><span className="font-medium text-slate-900">{t.name}</span> {!t.active && <Active on={false} />}</Td>
                  <Td>{name(o.departments, t.deptId)}</Td>
                  <Td>{name(o.people, t.lead) || <span className="text-slate-400">Not set</span>}</Td>
                  <Td>{t.people}</Td>
                  <Td className="text-right"><button onClick={() => { setId(t._id); setF({ ...T0, ...t, lead: t.lead ?? "", members: emps.filter((p: Any) => p.teamId === t._id).map((p: Any) => p.id) }); }} className="text-sm font-medium text-brand-700 hover:text-brand-800">Edit</button></Td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty title="No teams yet" text={depts.length ? undefined : "Add a department first."} />}
      </Card>
      <Card title={id ? "Edit team" : "Add a team"}>
        <form onSubmit={submit} className="space-y-4">
          <Input label="Name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <Select label="Department" value={f.deptId} onChange={(v) => setF({ ...f, deptId: v })}>
            <option value="">Choose...</option>
            {depts.map((d: Any) => <option key={d._id} value={d._id}>{d.name}{d.branchId ? ` (${name(o.branches, d.branchId)})` : ""}</option>)}
          </Select>
          <PersonSelect o={o} reload={reload} label="Team lead" value={f.lead} onChange={(v) => setF({ ...f, lead: v })} hint="Gets the Team Lead role for this team." />
          <div>
            <span className="mb-1.5 block text-xs font-medium text-slate-600">Members ({f.members.length})</span>
            <input placeholder="Search people" value={q} onChange={(e) => setQ(e.target.value)} className={inputCls} />
            <div className="mt-2 max-h-48 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
              {shown.map((p: Any) => <Check key={p.id} label={`${p.name}${p.eid ? ` (${p.eid})` : ""}${p.teamId && p.teamId !== id ? ` - in ${name(o.teams, p.teamId)}` : ""}`} checked={f.members.includes(p.id)} onChange={() => toggle(p.id)} />)}
            </div>
            <span className="mt-1 block text-xs text-slate-500">A person belongs to one team. Ticking someone moves them here.</span>
          </div>
          {id && <Check label="Active" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />}
          <div className="flex gap-2">
            <Btn disabled={busy || !f.deptId} className="flex-1">{id ? "Save team" : "Add team"}</Btn>
            {id && <Btn type="button" variant="sec" onClick={reset}>Cancel</Btn>}
          </div>
          {id && <button type="button" onClick={() => confirm(`Delete ${f.name}?`) && send("DELETE", `/api/org/teams/${id}`, undefined, "Team deleted.", reset)} className="text-xs font-medium text-red-600">Delete team</button>}
        </form>
      </Card>
    </div>
  );
}

// ---------------- roles ----------------
const R0 = { name: "", perms: [] as string[], defaultScope: "self" };
function Roles({ o, busy, send }: Ctx) {
  const [f, setF] = useState<Any>(R0);
  const [id, setId] = useState("");
  const [locked, setLocked] = useState(false);
  const [system, setSystem] = useState(false);
  const reset = () => { setF(R0); setId(""); setLocked(false); setSystem(false); };
  const submit = (e: FormEvent) => { e.preventDefault(); send(id ? "PUT" : "POST", id ? `/api/org/roles/${id}` : "/api/org/roles", f, id ? "Role saved." : "Role created.", reset); };
  const scopeLabel = (k: string) => o.scopes.find((s: Any) => s.key === k)?.label ?? k;
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card className="lg:col-span-2" flush title={`Roles (${o.roles.length})`} subtitle="System roles come built in. Create your own, such as Area Supervisor, with any set of permissions.">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500"><tr><Th>Role</Th><Th>Usual scope</Th><Th>Permissions</Th><Th>Held by</Th><Th /></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {o.roles.map((r: Any) => (
              <tr key={r._id}>
                <Td><span className="font-medium text-slate-900">{r.name}</span> {r.system ? <Badge tone="blue">System</Badge> : <Badge tone="plum">Custom</Badge>}</Td>
                <Td>{scopeLabel(r.defaultScope)}</Td>
                <Td>{r.perms.length} of {o.perms.length}</Td>
                <Td>{r.holders}</Td>
                <Td className="text-right"><button onClick={() => { setId(r._id); setLocked(!!r.locked); setSystem(!!r.system); setF({ name: r.name, perms: [...r.perms], defaultScope: r.defaultScope }); }} className="text-sm font-medium text-brand-700 hover:text-brand-800">{r.locked ? "View" : "Edit"}</button></Td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card title={id ? (locked ? "HR Admin (fixed)" : "Edit role") : "Create a role"}>
        <form onSubmit={submit} className="space-y-4">
          <Input label="Role name" required disabled={system} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <Select label="Usual scope" value={f.defaultScope} onChange={(v) => setF({ ...f, defaultScope: v })} hint="Suggested when you assign the role. Each assignment can still pick its own scope.">
            {o.scopes.map((s: Any) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </Select>
          <div>
            <span className="mb-1.5 block text-xs font-medium text-slate-600">Permissions</span>
            <div className="space-y-1.5 rounded-lg border border-slate-200 p-3">
              {o.perms.map((p: Any) => (
                <Check key={p.key} label={p.label} disabled={locked} checked={f.perms.includes(p.key)}
                  onChange={(e) => setF({ ...f, perms: e.target.checked ? [...f.perms, p.key] : f.perms.filter((x: string) => x !== p.key) })} />
              ))}
            </div>
          </div>
          {!locked && (
            <div className="flex gap-2">
              <Btn disabled={busy} className="flex-1">{id ? "Save role" : "Create role"}</Btn>
              {id && <Btn type="button" variant="sec" onClick={reset}>Cancel</Btn>}
            </div>
          )}
          {locked && <Btn type="button" variant="sec" className="w-full" onClick={reset}>Close</Btn>}
          {id && !system && <button type="button" onClick={() => confirm(`Delete the role ${f.name}?`) && send("DELETE", `/api/org/roles/${id}`, undefined, "Role deleted.", reset)} className="text-xs font-medium text-red-600">Delete role</button>}
        </form>
      </Card>
    </div>
  );
}

// ---------------- assignments ----------------
const A0 = { uid: "", roleId: "", scope: "self", scopeId: "" };
function Assignments({ o, busy, send, name, reload }: Ctx) {
  const [f, setF] = useState<Any>(A0);
  const [q, setQ] = useState("");
  const units: Record<string, Any[]> = { branch: o.branches, dept: o.departments, team: o.teams };
  const unitList = (units[f.scope] ?? []).filter((x: Any) => x.active);
  const roleOf = (id: string) => o.roles.find((r: Any) => r._id === id);
  const rows = o.assignments.filter((a: Any) => !q || `${name(o.people, a.uid)} ${roleOf(a.roleId)?.name ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  const scopeText = (a: Any) => {
    const s = o.scopes.find((x: Any) => x.key === a.scope)?.label ?? a.scope;
    const u = a.scopeId ? name(units[a.scope] ?? o.branches, a.scopeId) || name([...o.branches, ...o.departments, ...o.teams], a.scopeId) : "";
    return u ? `${a.scope === "company" ? "Whole company" : s.replace("Their ", "")}: ${u}` : s;
  };
  const submit = (e: FormEvent) => { e.preventDefault(); send("POST", "/api/org/assignments", f, "Role assigned.", () => setF(A0)); };
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card className="lg:col-span-2" flush title={`Assignments (${o.assignments.length})`} subtitle="Company-wide HR, MD and every employee's own access are built in and not listed. Unit heads get their role automatically."
        right={<input placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} className={inputCls + " !w-44 !py-1.5"} />}>
        {rows.length ? (
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500"><tr><Th>Person</Th><Th>Role</Th><Th>Scope</Th><Th>Source</Th><Th /></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((a: Any) => (
                <tr key={a._id}>
                  <Td className="font-medium text-slate-900">{name(o.people, a.uid) || <span className="text-slate-400">Former employee</span>}</Td>
                  <Td>{roleOf(a.roleId)?.name}</Td>
                  <Td>{scopeText(a)}</Td>
                  <Td><Badge tone={a.src === "head" ? "gold" : a.src === "migration" ? "sapphire" : "slate"}>{a.src === "head" ? "Unit head" : a.src === "migration" ? "Migrated" : "Manual"}</Badge></Td>
                  <Td className="text-right">{a.src !== "head" && <button onClick={() => confirm("Remove this role assignment?") && send("DELETE", `/api/org/assignments/${a._id}`, undefined, "Assignment removed.")} className="text-sm font-medium text-red-600 hover:text-red-700">Remove</button>}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty title="No role assignments" text="Assign a role to give someone access beyond their own records." />}
      </Card>
      <Card title="Assign a role">
        <form onSubmit={submit} className="space-y-4">
          <PersonSelect o={o} reload={reload} label="Person" value={f.uid} onChange={(v) => setF({ ...f, uid: v })} />
          <Select label="Role" value={f.roleId} onChange={(v) => setF({ ...f, roleId: v, scope: roleOf(v)?.defaultScope ?? "self", scopeId: "" })}>
            <option value="">Choose...</option>
            {o.roles.map((r: Any) => <option key={r._id} value={r._id}>{r.name}</option>)}
          </Select>
          <Select label="Scope" value={f.scope} onChange={(v) => setF({ ...f, scope: v, scopeId: "" })}>
            {o.scopes.map((s: Any) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </Select>
          {units[f.scope] && (
            <Select label={`Which ${f.scope === "dept" ? "department" : f.scope}`} value={f.scopeId} onChange={(v) => setF({ ...f, scopeId: v })} hint={`"Their own" follows the person if they move ${f.scope === "dept" ? "department" : f.scope}.`}>
              <option value="">Their own {f.scope === "dept" ? "department" : f.scope}</option>
              {unitList.map((x: Any) => <option key={x._id} value={x._id}>{x.name}</option>)}
            </Select>
          )}
          <Btn disabled={busy || !f.uid || !f.roleId} className="w-full">Assign role</Btn>
        </form>
      </Card>
    </div>
  );
}
