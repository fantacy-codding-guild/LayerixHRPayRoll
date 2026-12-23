"use client";
import Link from "next/link";
import { FormEvent, ReactNode, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, type GoLink } from "@/lib/client";
import { Avatar, Badge, Btn, Card, Check, Input, Msg, PageHeader, btnCls, inputCls } from "./ui";
import { useApi, useSubmit, type Any } from "./hooks";
import { fmtDate, inr } from "@/lib/fmt";
import { PositionPicker, QuickUnit, deptLabel, type Options } from "./PositionPicker";
import { SalaryFill, SalaryTable, thisMonth } from "./Salary";
import { breakup, esiDue, exLines, grossFor, splitGross, type Parts, type PayRules } from "@/lib/salary";
import { ACCOUNT_ROLE, positionInfo, same, type Position } from "@/lib/positionkinds";

const blank = {
  name: "", email: "", eid: "", bioId: "", desig: "", dept: "", branch: "", loc: "", dob: "", gender: "", doj: "", phone: "",
  pan: "", aadhaar4: "", uan: "", pfNo: "", esicNo: "", bank: "", acc: "", ifsc: "",
  basic: "", hra: "", ta: "", sp: "", pf: true, esic: false, payFreq: "", photo: "",
  mgr: "", teamId: "", seeSal: false,
};
type F = typeof blank;
type Unit = { branchId?: string; deptId?: string; teamId?: string };

// Resize to 96x96 JPEG in the browser (about 4 KB) so the MongoDB free tier isn't wasted
async function shrink(file: File) {
  const bmp = await createImageBitmap(file);
  const c = document.createElement("canvas");
  c.width = c.height = 96;
  const m = Math.min(bmp.width, bmp.height);
  c.getContext("2d")!.drawImage(bmp, (bmp.width - m) / 2, (bmp.height - m) / 2, m, m, 0, 0, 96, 96);
  return c.toDataURL("image/jpeg", 0.7);
}

const today = () => new Date().toISOString().slice(0, 10);
const EMPLOYEE: Position = { kind: "employee", branchIds: [], deptId: null, teamId: null };
const Sel = ({ label, value, onChange, options, empty, hint, disabled }: { label: string; value: string; onChange: (v: string) => void; options: { v: string; l: string }[]; empty: string; hint?: ReactNode; disabled?: boolean }) => (
  <label className="block">
    <span className="mb-1.5 block text-xs font-medium text-slate-600">{label}</span>
    <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={inputCls}>
      <option value="">{empty}</option>
      {options.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
    </select>
    {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
  </label>
);

/**
 * Add or edit a person. The first question is who they are (employee, team lead, branch manager, HR...): the answer
 * decides what else is asked and what they can see, so nothing has to be set up on another screen afterwards.
 * `account` = a login-only HR / Finance / owner account that is being turned into an employee.
 */
export default function EmployeeForm({ id, account, base = "/hr/employees" }: { id?: string; account?: string; base?: string }) {
  const r = useRouter();
  const [f, setF] = useState<F>(blank);
  const [extras, setExtras] = useState<Record<string, string>>({});
  const [meta, setMeta] = useState({ active: false, exited: false, lwd: "" });
  const [err, setErr] = useState("");
  const [go, setGo] = useState<GoLink | null>(null); // a page that solves the error, offered as a button
  const [ok, setOk] = useState("");
  const { run, busy } = useSubmit();
  const [lwd, setLwd] = useState(today());
  const [confirm, setConfirm] = useState("");
  const [reason, setReason] = useState("");
  const [can, setCan] = useState({ edit: !id, pay: true, roles: false, self: false, remove: false }); // an existing person: filled from the API
  const [pos, setPos] = useState<Position>(EMPLOYEE);
  const [was, setWas] = useState<Position & { also: string[] }>({ ...EMPLOYEE, also: [] });
  const [more, setMore] = useState(!!id); // adding someone starts with the few fields a login needs
  const [late, setLate] = useState<Unit | null>(null); // a unit just created in the picker, not in the lists yet
  const [payroll, setPayroll] = useState(true); // HR, Finance and MD may be a login only
  const { data: m } = useApi<Any>("/api/meta");
  const { data: o, err: optErr, reload } = useApi<Options>(can.edit ? `/api/org/options${account ? `?account=${account}` : ""}` : null);

  useEffect(() => {
    if (!id) return;
    api<Any>(`/api/employees/${id}`).then((e) => {
      const n: Record<string, unknown> = { ...blank };
      for (const k of Object.keys(blank)) if (e[k] !== undefined && e[k] !== null) n[k] = k === "mgr" || k === "teamId" ? String(e[k]) : e[k];
      setF(n as F);
      setExtras(Object.fromEntries((e.extras ?? []).map((x: Any) => [x.k, String(x.a)])));
      setMeta({ active: !!e.active, exited: !!e.exited, lwd: e.lwd || "" });
      setPos({ kind: e.position.kind, branchIds: e.position.branchIds, deptId: e.position.deptId, teamId: e.position.teamId });
      setWas(e.position);
      setCan(e.can);
    }).catch((x) => setErr(x.message));
  }, [id]);
  // a login-only account being turned into an employee: start from its name, email and present role
  const from = o?.account;
  useEffect(() => {
    if (!from) return;
    /* eslint-disable react-hooks/set-state-in-effect -- fills the form once the account has been read */
    setF((x) => ({ ...x, name: from.name, email: from.email }));
    setPos({ kind: from.position.kind, branchIds: from.position.heads, deptId: null, teamId: null });
    setWas(from.position);
    setMeta((x) => ({ ...x, active: from.active }));
    setErr(""); setGo(null);
    /* eslint-enable react-hooks/set-state-in-effect */
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once per account, not on every reload of the lists
  }, [from?.id]);

  const t = (k: Exclude<keyof F, "pf" | "esic" | "photo" | "seeSal">, label: string, extra: object = {}) => (
    <Input label={label} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...extra} />
  );
  const gross = ["basic", "hra", "ta", "sp"].reduce((s, k) => s + (Number(f[k as keyof F]) || 0), 0);
  const comps: Any[] = m?.components ?? [];
  const rules: PayRules | undefined = m?.pay;
  const info = positionInfo(pos.kind);
  const loginOnly = !id && !account && info.loginOnly && !payroll;
  const branch = o?.branches.find((b) => b.name === f.branch);
  // the branch's own departments and the company-wide ones; one entry per name (the branch's own wins)
  const depts = (o?.departments ?? []).filter((d) => !d.branchId || !branch || d.branchId === branch.id)
    .sort((a, b) => Number(!!b.branchId) - Number(!!a.branchId)).filter((d, i, l) => l.findIndex((x) => x.name === d.name) === i).sort((a, b) => a.name.localeCompare(b.name));
  const dept = depts.find((d) => d.name === f.dept);
  const teams = (o?.teams ?? []).filter((x) => x.deptId === dept?.id);
  const setBranch = (name: string) => setF((x) => ({ ...x, branch: name }));
  const setDept = (name: string) => {
    const d = depts.find((x) => x.name === name);
    setF((x) => ({ ...x, dept: name, teamId: "", branch: d?.branchId && !x.branch ? o!.branches.find((b) => b.id === d.branchId)?.name ?? "" : x.branch }));
  };
  // someone who heads a unit works there, unless HR says otherwise below
  const placeIn = (unit: Unit) => setF((x) => {
    const t = o?.teams.find((y) => y.id === unit.teamId), d = o?.departments.find((y) => y.id === (t?.deptId ?? unit.deptId));
    const b = o?.branches.find((y) => y.id === (unit.branchId ?? d?.branchId ?? ""));
    return { ...x, ...(t && d ? { teamId: t.id, dept: d.name } : d && !x.dept ? { dept: d.name } : {}), ...(b && !x.branch ? { branch: b.name } : {}) };
  });
  const onUnit = (unit: Unit) => {
    const known = unit.branchId || o?.teams.some((y) => y.id === unit.teamId) || o?.departments.some((y) => y.id === unit.deptId);
    if (known) placeIn(unit); else setLate(unit);
  };
  useEffect(() => {
    if (!late || !(o?.teams.some((y) => y.id === late.teamId) || o?.departments.some((y) => y.id === late.deptId))) return;
    /* eslint-disable react-hooks/set-state-in-effect -- the lists were reloaded: now the new unit can be filled in below */
    placeIn(late);
    setLate(null);
    /* eslint-enable react-hooks/set-state-in-effect */
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the lists or the new unit change
  }, [o, late]);
  // the salary: what the amounts above come to
  const num = (k: "basic" | "hra" | "ta" | "sp") => Number(f[k]) || 0;
  const pay = { basic: num("basic"), hra: num("hra"), ta: num("ta"), sp: num("sp") };
  const payOpts = { m: thisMonth(), state: branch?.state, gender: f.gender, ex: exLines(Object.entries(extras).map(([k, a]) => ({ k, a: Number(a) })), comps) };
  const fill = (p: Parts, esic: boolean) => setF((x) => ({ ...x, basic: String(p.basic), hra: String(p.hra), ta: String(p.ta), sp: String(p.sp), esic }));
  const refill = (gross: number) => { const p = splitGross(gross, rules!.split); fill(p, esiDue(p, rules!, payOpts.m)); };
  const onlyBasic = !!rules && rules.split.basic < 100 && pay.basic > 0 && !pay.hra && !pay.ta && !pay.sp;
  // who they report to when nobody is picked: the nearest head above them
  const me = id ?? account ?? "";
  const above = [teams.find((x) => x.id === f.teamId)?.head, dept?.head, branch?.head, o?.branches.find((b) => b.isMain)?.head].find((h) => h && h.id !== me);
  const auto = pos.kind === "employee" ? above?.name : undefined;
  const managers = (o?.people ?? []).filter((x) => x.id !== me).map((x) => ({ v: x.id, l: `${x.name}${x.eid ? ` (${x.eid})` : ""}${x.note ? `, ${x.note}` : ""}` }));

  const failed = (x: unknown) => { setErr((x as Error).message); setGo((x as { go?: GoLink }).go ?? null); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const save = (e: FormEvent) => {
    e.preventDefault();
    return run(async () => {
      setErr(""); setOk(""); setGo(null);
      if (info.unit === "branches" && !pos.branchIds.length) return setErr(`Choose the branch for the ${info.label.toLowerCase()}.`);
      if (loginOnly) {
        try {
          const j = await api<Any>("/api/users", "POST", { name: f.name, email: f.email, role: ACCOUNT_ROLE[pos.kind as keyof typeof ACCOUNT_ROLE] });
          if (!j.emailed) alert("Account added. No invite email was sent (email is off or not configured), so ask them to use First time login.");
          r.push("/hr/users");
        } catch (x) { failed(x); }
        return;
      }
      const position = can.roles || (!id && o?.can.roles) ? (id && same(pos, was) ? undefined : pos) : undefined; // unchanged = leave their access alone
      const body = { ...f, position, from: account, extras: Object.entries(extras).filter(([, a]) => Number(a) > 0).map(([k, a]) => ({ k, a: Number(a) })) };
      try {
        if (id) await api(`/api/employees/${id}`, "PUT", { ...body, exited: meta.exited });
        else { const j = await api<Any>("/api/employees", "POST", body); if (!j.emailed) alert("Saved. No invite email was sent (email is off or not configured), so ask them to use First time login."); }
        r.push(base);
      } catch (x) { failed(x); }
    });
  };

  const status = (action: "left" | "rejoin") => run(async () => {
    setErr(""); setOk("");
    try {
      await api(`/api/employees/${id}/status`, "POST", { action, lwd });
      setMeta({ ...meta, exited: action === "left", lwd: action === "left" ? lwd : "" });
      setOk(action === "left" ? "Marked as left. Login is blocked and payslip history is kept." : "Employee re-activated.");
    } catch (x) { setErr((x as Error).message); }
  });
  const remove = () => run(async () => {
    setErr("");
    try { await api(`/api/employees/${id}`, "DELETE", { reason }); r.push(base); } catch (x) { setErr((x as Error).message); }
  });
  const word = f.eid || "DELETE";

  return (
    <>
      <PageHeader title={id ? f.name || "Edit employee" : "Add employee"} subtitle={id ? "Their role, details, salary and status." : account ? "The same login, now with their own payslips, leave and attendance." : "Say who they are first. The email you enter is their login."}
        actions={<Link href={base} className={btnCls("sec")}>Back to employees</Link>} />
      <Msg err={err || optErr} ok={ok} />
      {err && go && <Link href={go.href} className={btnCls("pri", "mb-4")}>{go.label}</Link>}
      <form onSubmit={save} className="space-y-6">
        <fieldset disabled={!can.edit} className="space-y-6">
        <Card title="Who is this person?" subtitle="This decides what they manage and what they can see. You can change it later.">
          {!o ? <p className="text-sm text-slate-500">{can.edit ? "Loading…" : info.label}</p>
            : o.can.roles && !can.self ? (
              <>
                <PositionPicker o={o} value={pos} onChange={setPos} self={me || undefined} reload={reload} onUnit={onUnit} />
                {!id && !account && info.loginOnly && (
                  <div className="mt-4 rounded-lg bg-slate-50 p-4">
                    <p className="text-sm font-medium text-slate-900">Are they also on the payroll?</p>
                    <div className="mt-2 flex flex-wrap gap-6 text-sm text-slate-700">
                      <label className="flex items-center gap-2"><input type="radio" checked={payroll} onChange={() => setPayroll(true)} /> Yes: payslips, leave and attendance of their own</label>
                      <label className="flex items-center gap-2"><input type="radio" checked={!payroll} onChange={() => setPayroll(false)} /> No: a login only</label>
                    </div>
                  </div>
                )}
                {["team_lead", "dept_manager", "branch_manager"].includes(pos.kind) && <div className="mt-4"><Check label="May also see their people's gross salary" checked={f.seeSal} onChange={(e) => setF({ ...f, seeSal: e.target.checked })} /></div>}
                {info.office && !(id && same(pos, was)) && <p className="mt-4 text-xs text-slate-500">This role reaches salaries or payments. Ask them to turn on two-step login under Security.</p>}
                {was.also.length > 0 && <p className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">They also hold: {was.also.join("; ")}. Change these under <Link href="/hr/org" className="font-medium text-brand-700">Organisation and roles</Link>.</p>}
              </>
            ) : <p className="text-sm text-slate-700"><b>{info.label}</b>. {can.self ? "Someone else in HR must change your own role." : id ? "Only company HR can change this." : "Company HR can make them a manager afterwards."}</p>}
        </Card>

        <Card title="Account and identity">
          <div className="grid gap-4 sm:grid-cols-3">
            {t("name", "Full name *", { required: true })}
            {t("email", "Email (login) *", { type: "email", required: true, disabled: meta.active, hint: meta.active ? "Locked: the employee has activated the account" : undefined })}
            {!loginOnly && <>{t("eid", "Employee ID *", { required: true })}
            {t("doj", "Date of joining *", { type: "date", required: true })}
            {t("desig", "Designation")}
            {t("phone", "Mobile", { maxLength: 10 })}
            {more && <>{t("dob", "Date of birth", { type: "date" })}
            <Sel label="Gender" value={f.gender} onChange={(v) => setF({ ...f, gender: v })} empty="Not given" options={[{ v: "f", l: "Female" }, { v: "m", l: "Male" }, { v: "o", l: "Other" }]} />
            {t("loc", "Work location")}
            {t("bioId", "Biometric device number", { hint: "Only if the attendance device uses a different number than the employee ID" })}</>}</>}
          </div>
          {!loginOnly && more && <div className="mt-5 flex items-center gap-4 border-t border-slate-100 pt-5">
            <Avatar name={f.name} src={f.photo} size="h-14 w-14 text-sm" />
            <div>
              <p className="text-xs font-medium text-slate-600">Photo (optional)</p>
              <div className="mt-1 flex items-center gap-3">
                <input type="file" accept="image/*" className="text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-brand-700"
                  onChange={async (e) => { const x = e.target.files?.[0]; if (x) setF({ ...f, photo: await shrink(x) }); }} />
                {f.photo && <button type="button" className="text-xs font-medium text-red-600" onClick={() => setF({ ...f, photo: "" })}>Remove</button>}
              </div>
              <p className="mt-1 text-xs text-slate-400">Resized to 96 x 96 px (about 4 KB) before saving.</p>
            </div>
          </div>}
        </Card>

        {!loginOnly && <>
        <Card title="Where they work" subtitle="Their branch decides holidays and professional tax. Their manager approves their leave and claims.">
          {o ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <Sel label={`Branch${o.can.all ? "" : " *"}`} value={f.branch} onChange={setBranch} options={o.branches.map((b) => ({ v: b.name, l: b.name }))} empty="No branch"
                hint={!o.branches.length ? <Link href="/hr/org" className="font-medium text-brand-700">Add the first branch</Link> : undefined} />
              <div><Sel label="Department" value={f.dept} onChange={setDept} options={depts.map((d) => ({ v: d.name, l: deptLabel(o, d) }))} empty="No department" />
                {o.can.units && <QuickUnit kind="departments" onAdded={(_, name) => { reload(); setF((x) => ({ ...x, dept: name, teamId: "" })); }} />}</div>
              <div><Sel label="Team" value={f.teamId} onChange={(v) => setF({ ...f, teamId: v })} options={teams.map((x) => ({ v: x.id, l: x.name }))} empty={dept ? "No team" : "Choose a department first"} disabled={!dept} />
                {o.can.units && <QuickUnit kind="teams" deptId={dept?.id} onAdded={(tid) => { reload(); setF((x) => ({ ...x, teamId: tid })); }} />}</div>
              <Sel label="Reports to" value={f.mgr} onChange={(v) => setF({ ...f, mgr: v })} options={managers} empty={auto ? `${auto} (head of their unit)` : "The head of their unit"} hint="Pick someone only if it's a different person" />
            </div>
          ) : <p className="text-sm text-slate-700">{[f.branch, f.dept].filter(Boolean).join(" / ") || "Not set"}</p>}
        </Card>

        {!more && (
          <button type="button" onClick={() => setMore(true)} className="flex w-full flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-slate-300 bg-white px-5 py-4 text-left hover:border-brand-400">
            <span><span className="block text-sm font-semibold text-slate-900">Details you can add later</span><span className="block text-xs text-slate-500">Date of birth, gender, photo{o?.can.pay ? ", PAN, bank account, PF and ESIC. PAN and bank account are needed before their first salary." : " and work location."}</span></span>
            <span className="text-sm font-medium text-brand-700">Add them now</span>
          </button>
        )}
        {(id ? can.pay : o?.can.pay) && <>
        {more && <Card title="Statutory and bank details" subtitle="PAN and bank account are needed before the first salary.">
          <div className="grid gap-4 sm:grid-cols-3">
            {t("pan", "PAN", { maxLength: 10 })}
            {t("aadhaar4", "Aadhaar (last 4 digits only)", { maxLength: 4, inputMode: "numeric" })}
            {t("uan", "UAN (12 digits)", { maxLength: 12 })}
            {t("pfNo", "PF account number")}
            {t("esicNo", "ESIC number")}
            <div />
            {t("bank", "Bank name")}
            {t("acc", "Account number", { inputMode: "numeric" })}
            {t("ifsc", "IFSC", { maxLength: 11 })}
          </div>
        </Card>}

        <Card title="Monthly salary structure" subtitle="Amounts in rupees. Changes apply to draft payslips; published payslips never change."
          right={id && rules && gross > 0 ? <a href={`/api/employees/${id}/breakup`} className={btnCls("sec", "shrink-0 !py-1.5")}>Salary breakup (PDF)</a> : undefined}>
          {rules && can.edit && !can.self && <SalaryFill r={rules} pf={f.pf} state={payOpts.state} gender={f.gender} ex={payOpts.ex} onFill={fill} />}
          <div className="grid gap-4 sm:grid-cols-4">
            {t("basic", "Basic", { type: "number", min: 0 })}
            {t("hra", "House rent allowance", { type: "number", min: 0 })}
            {t("ta", "Travel allowance", { type: "number", min: 0 })}
            {t("sp", "Special allowance", { type: "number", min: 0 })}
          </div>
          {onlyBasic && can.edit && !can.self && (
            <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-slate-700">
              <p>All of the pay is in Basic, so PF is worked on the full {inr(pay.basic)}. Is {inr(pay.basic)} the whole salary?</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Btn type="button" variant="sec" className="!py-1.5" onClick={() => refill(pay.basic)}>It&apos;s the gross: split it</Btn>
                <Btn type="button" variant="sec" className="!py-1.5" onClick={() => refill(grossFor("net", pay.basic, rules!, { ...payOpts, pf: f.pf }))}>It&apos;s the take-home: work out the gross</Btn>
              </div>
            </div>
          )}
          {comps.length > 0 && (
            <div className="mt-4 border-t border-slate-100 pt-4">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Custom components (monthly)</p>
              <div className="grid gap-4 sm:grid-cols-4">
                {comps.map((c) => <Input key={c.k} label={`${c.n} (${c.t === "d" ? "deduction" : "earning"})`} type="number" min={0} value={extras[c.k] ?? ""} onChange={(e) => setExtras({ ...extras, [c.k]: e.target.value })} />)}
              </div>
            </div>
          )}
          <div className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-lg bg-slate-50 px-4 py-3">
            <div className="flex gap-6">
              <Check label="PF applicable" checked={f.pf} onChange={(e) => setF({ ...f, pf: e.target.checked })} />
              <Check label={rules?.wageRule === "code" ? "ESIC applicable (wages up to Rs 21,000)" : "ESIC applicable (gross up to Rs 21,000)"} checked={f.esic} onChange={(e) => setF({ ...f, esic: e.target.checked })} />
            </div>
            <div className="w-64"><Sel label="Paid" value={f.payFreq} onChange={(v) => setF({ ...f, payFreq: v })} empty="Monthly"
              options={[{ v: "semi", l: "Twice a month (1st-15th, 16th-end)" }, { v: "weekly", l: "Weekly (Monday to Sunday)" }]} /></div>
            <p className="text-sm text-slate-600">Fixed monthly gross <b className="text-slate-900">{inr(gross)}</b> <span className="text-slate-400">| Annual {inr(gross * 12)}</span></p>
          </div>
          {rules && gross > 0 && (
            <div className="mt-5">
              <SalaryTable b={breakup({ ...pay, pf: f.pf, esic: f.esic }, rules, payOpts)} r={rules} />
              <p className="mt-2 text-xs text-slate-500">For a full month, before income tax (TDS).{!rules.ptAuto ? " Professional tax is off in Settings, Payroll options, so it isn't shown." : !branch ? " Choose a branch to include professional tax." : ""}</p>
              {!f.esic && esiDue(pay, rules, payOpts.m) && <p className="mt-1 text-xs text-amber-700">This pay is within the ESIC limit, but ESIC is off. Tick it unless they are exempt.</p>}
            </div>
          )}
        </Card>
        </>}
        </>}
        </fieldset>

        <div className="sticky bottom-0 -mx-4 flex gap-3 border-t border-slate-200 bg-white/90 px-4 py-3 backdrop-blur sm:-mx-8 sm:px-8">
          {can.edit && <Btn disabled={busy || !o}>{busy ? "Saving..." : id ? "Save changes" : account ? "Save as employee" : loginOnly ? "Add account" : `Add ${info.label.replace(/[A-Z][a-z]+/g, (w) => w.toLowerCase())}`}</Btn>}
          <Btn type="button" variant="sec" onClick={() => r.push(base)}>{can.edit ? "Cancel" : "Back"}</Btn>
        </div>
      </form>

      {id && can.edit && !can.self && (
        <div className="mt-6 space-y-6">
          <Card title="Employment status" subtitle="Leaving the company blocks login but keeps all payslips.">
            {meta.exited ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3"><Badge tone="slate">Left the company</Badge><span className="text-sm text-slate-600">Last working day {fmtDate(meta.lwd)}</span></div>
                <Btn type="button" variant="sec" disabled={busy} onClick={() => status("rejoin")}>Re-activate employee</Btn>
              </div>
            ) : (
              <div className="flex flex-wrap items-end gap-3">
                <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Last working day</span><input type="date" value={lwd} onChange={(e) => setLwd(e.target.value)} className={inputCls + " !w-48"} /></label>
                <Btn type="button" variant="sec" disabled={busy || !lwd} onClick={() => status("left")}>Mark as left the company</Btn>
                <p className="w-full text-xs text-slate-500">Payroll can still be generated for the month of the last working day, then stops.</p>
              </div>
            )}
          </Card>
          {can.remove && (
            <section className="rounded-xl border border-red-200 bg-red-50/40 p-5">
              <h2 className="text-sm font-semibold text-red-800">Remove this person</h2>
              <p className="mt-1 text-sm text-red-700/80">For someone added by mistake. They can&apos;t sign in and leave every list, and their email can be used again. Payslips, requests and attendance are kept. If they simply left, use &quot;Mark as left&quot; above.</p>
              <div className="mt-4 flex flex-wrap items-end gap-3">
                <label className="block"><span className="mb-1.5 block text-xs font-medium text-red-800">Reason (kept in the audit log)</span><input value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls + " !w-72"} /></label>
                <label className="block"><span className="mb-1.5 block text-xs font-medium text-red-800">Type <b>{word}</b> to confirm</span><input value={confirm} onChange={(e) => setConfirm(e.target.value)} className={inputCls + " !w-56"} /></label>
                <Btn type="button" variant="danger" disabled={busy || confirm !== word || reason.trim().length < 3} onClick={remove}>Remove</Btn>
              </div>
            </section>
          )}
        </div>
      )}
    </>
  );
}
