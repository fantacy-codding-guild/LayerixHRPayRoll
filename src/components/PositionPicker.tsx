"use client";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/client";
import { POSITIONS, positionInfo, type Position, type PositionKind } from "@/lib/positionkinds";
import { Btn, Check, inputCls } from "./ui";

export type Options = {
  branches: { id: string; name: string; isMain: boolean; state?: string; head: { id: string; name: string } | null }[];
  departments: { id: string; name: string; branchId: string | null; head: { id: string; name: string } | null }[];
  teams: { id: string; name: string; deptId: string; head: { id: string; name: string } | null }[];
  people: { id: string; name: string; eid: string; note: string }[];
  can: { roles: boolean; units: boolean; all: boolean; pay: boolean };
  account: { id: string; name: string; email: string; active: boolean; position: Position & { also: string[]; heads: string[] } } | null;
};

export const deptLabel = (o: Options, d: Options["departments"][number]) => `${d.name}${d.branchId ? ` (${o.branches.find((b) => b.id === d.branchId)?.name ?? "another branch"})` : ""}`;

/** Adds a department or team without leaving the form. */
export function QuickUnit({ kind, deptId, branchId, onAdded }: { kind: "departments" | "teams"; deptId?: string; branchId?: string; onAdded: (id: string, name: string) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const word = kind === "teams" ? "team" : "department";
  if (kind === "teams" && !deptId) return null;
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="mt-1 text-xs font-medium text-brand-700 hover:text-brand-800">+ Add a new {word}</button>;
  const add = async () => {
    if (!name.trim()) return;
    setBusy(true); setErr("");
    try {
      const j = await api<{ id: string }>(`/api/org/${kind}`, "POST", kind === "teams" ? { name, deptId } : { name, branchId: branchId || null });
      onAdded(j.id, name.trim());
      setName(""); setOpen(false);
    } catch (x) { setErr((x as Error).message); }
    setBusy(false);
  };
  return (
    <div className="mt-2">
      <div className="flex gap-2">
        <input autoFocus value={name} aria-label={`New ${word} name`} placeholder={`New ${word} name`} onChange={(e) => setName(e.target.value)} className={inputCls}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
        <Btn type="button" disabled={busy || !name.trim()} onClick={add}>Add</Btn>
        <Btn type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Btn>
      </div>
      {err && <p className="mt-1 text-xs text-red-600">{err}</p>}
    </div>
  );
}

/**
 * "Who is this person?": the first question on the employee form. The choice decides what they manage and see, so nobody
 * has to visit the Organisation screen afterwards. `self` is the person being edited, so they aren't listed as replaced.
 */
export function PositionPicker({ o, value, onChange, self, reload, onUnit }: {
  o: Options; value: Position; onChange: (p: Position) => void; self?: string; reload: () => void;
  onUnit?: (u: { deptId?: string; teamId?: string; branchId?: string }) => void; // place the person in the unit they'll head
}) {
  const info = positionInfo(value.kind);
  const pick = (kind: PositionKind) => onChange({ kind, branchIds: positionInfo(kind).unit === "branches" ? value.branchIds : [], deptId: null, teamId: null });
  const replaced = (h: { id: string; name: string } | null | undefined) => (h && h.id !== self ? h.name : "");
  const dept = o.departments.find((d) => d.id === value.deptId), team = o.teams.find((t) => t.id === value.teamId);
  const setDept = (id: string) => { onChange({ ...value, deptId: id || null }); if (id) onUnit?.({ deptId: id }); };
  const setTeam = (id: string) => { onChange({ ...value, teamId: id || null }); if (id) onUnit?.({ teamId: id }); };
  const [teamDept, setTeamDept] = useState("");
  const inDept = teamDept || team?.deptId || "";
  const warn = info.key === "branch_manager" ? o.branches.filter((b) => value.branchIds.includes(b.id) && replaced(b.head)).map((b) => `${b.name}: ${b.head!.name}`)
    : info.key === "dept_manager" && replaced(dept?.head) ? [`${dept!.name}: ${dept!.head!.name}`] : info.key === "team_lead" && replaced(team?.head) ? [`${team!.name}: ${team!.head!.name}`] : [];

  return (
    <div>
      <div role="radiogroup" aria-label="Who is this person?" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {POSITIONS.map((p) => {
          const on = p.key === value.kind;
          return (
            <label key={p.key} className={`cursor-pointer rounded-lg border p-3 transition ${on ? "border-brand-600 bg-brand-50 ring-1 ring-brand-600" : "border-slate-200 hover:border-brand-300"}`}>
              <span className="flex items-center gap-2 text-sm font-semibold text-slate-900"><input type="radio" name="position" checked={on} onChange={() => pick(p.key)} className="text-brand-600 focus:ring-brand-500" />{p.label}</span>
              <span className="mt-1 block text-xs text-slate-500">{p.does}</span>
            </label>
          );
        })}
      </div>

      {info.unit === "branches" && (
        <fieldset className="mt-4 rounded-lg border border-slate-200 p-4">
          <legend className="px-1 text-xs font-medium text-slate-600">{info.key === "branch_hr" ? "HR for which branches? *" : "Which branches do they head? *"}</legend>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            {o.branches.map((b) => (
              <Check key={b.id} label={`${b.name}${b.isMain ? " (main)" : ""}`} checked={value.branchIds.includes(b.id)} onChange={(e) => {
                const ids = e.target.checked ? [...value.branchIds, b.id] : value.branchIds.filter((x) => x !== b.id);
                onChange({ ...value, branchIds: ids });
                if (e.target.checked) onUnit?.({ branchId: b.id });
              }} />
            ))}
          </div>
          {!o.branches.length && <p className="text-sm text-slate-500">No branches yet. <Link href="/hr/org" className="font-medium text-brand-700">Add the first branch</Link>, then come back.</p>}
          {info.key === "branch_manager" && o.branches.some((b) => b.isMain && value.branchIds.includes(b.id)) && <p className="mt-2 text-xs text-slate-500">The head of the main branch oversees every branch.</p>}
        </fieldset>
      )}
      {info.unit === "dept" && (
        <div className="mt-4 max-w-md">
          <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Which department do they manage? *</span>
            <select required value={value.deptId ?? ""} onChange={(e) => setDept(e.target.value)} className={inputCls}><option value="">Choose…</option>{o.departments.map((d) => <option key={d.id} value={d.id}>{deptLabel(o, d)}</option>)}</select></label>
          {o.can.units && <QuickUnit kind="departments" onAdded={(id) => { reload(); setDept(id); }} />}
        </div>
      )}
      {info.unit === "team" && (
        <div className="mt-4 grid max-w-2xl gap-4 sm:grid-cols-2">
          <div><label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Department *</span>
            <select value={inDept} onChange={(e) => { setTeamDept(e.target.value); setTeam(""); }} className={inputCls}><option value="">Choose…</option>{o.departments.map((d) => <option key={d.id} value={d.id}>{deptLabel(o, d)}</option>)}</select></label>
            {o.can.units && <QuickUnit kind="departments" onAdded={(id) => { reload(); setTeamDept(id); setTeam(""); }} />}</div>
          <div><label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Which team do they lead? *</span>
            <select required disabled={!inDept} value={value.teamId ?? ""} onChange={(e) => setTeam(e.target.value)} className={inputCls}><option value="">{inDept ? "Choose…" : "Choose the department first"}</option>{o.teams.filter((t) => t.deptId === inDept).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
            {o.can.units && <QuickUnit kind="teams" deptId={inDept} onAdded={(id) => { reload(); setTeam(id); }} />}</div>
        </div>
      )}
      {warn.length > 0 && <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">Saving replaces the current head ({warn.join("; ")}). They stay an employee but no longer manage it.</p>}
    </div>
  );
}

