"use client";
import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client";
import { Avatar, Badge, Btn, Card, Check, Input, Msg, PageHeader, btnCls, inputCls } from "./ui";
import { useApi, useSubmit, type Any } from "./hooks";
import { fmtDate, inr } from "@/lib/fmt";

const blank = {
  name: "", email: "", eid: "", bioId: "", desig: "", dept: "", branch: "", loc: "", dob: "", gender: "", doj: "", phone: "",
  pan: "", aadhaar4: "", uan: "", pfNo: "", esicNo: "", bank: "", acc: "", ifsc: "",
  basic: "", hra: "", ta: "", sp: "", pf: true, esic: false, payFreq: "", photo: "",
  mgr: "", mscope: "", fin: false, seeSal: false,
};
type F = typeof blank;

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
const Sel = ({ label, value, onChange, options, empty }: { label: string; value: string; onChange: (v: string) => void; options: { v: string; l: string }[]; empty: string }) => (
  <label className="block">
    <span className="mb-1.5 block text-xs font-medium text-slate-600">{label}</span>
    <select value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}>
      <option value="">{empty}</option>
      {options.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
    </select>
  </label>
);

export default function EmployeeForm({ id }: { id?: string }) {
  const r = useRouter();
  const [f, setF] = useState<F>(blank);
  const [extras, setExtras] = useState<Record<string, string>>({});
  const [meta, setMeta] = useState({ active: false, exited: false, lwd: "" });
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const { run, busy } = useSubmit();
  const [lwd, setLwd] = useState(today());
  const [confirm, setConfirm] = useState("");
  const { data: m } = useApi<Any>("/api/meta");
  const { data: dir } = useApi<Any>("/api/directory");

  useEffect(() => {
    if (!id) return;
    api<Any>(`/api/employees/${id}`).then((e) => {
      const n: Record<string, unknown> = { ...blank };
      for (const k of Object.keys(blank)) if (e[k] !== undefined && e[k] !== null) n[k] = k === "mgr" ? String(e[k]) : e[k];
      setF(n as F);
      setExtras(Object.fromEntries((e.extras ?? []).map((x: Any) => [x.k, String(x.a)])));
      setMeta({ active: !!e.active, exited: !!e.exited, lwd: e.lwd || "" });
    }).catch((x) => setErr(x.message));
  }, [id]);

  const t = (k: Exclude<keyof F, "pf" | "esic" | "photo" | "fin" | "seeSal">, label: string, extra: object = {}) => (
    <Input label={label} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...extra} />
  );
  const gross = ["basic", "hra", "ta", "sp"].reduce((s, k) => s + (Number(f[k as keyof F]) || 0), 0);
  const comps: Any[] = m?.components ?? [];
  const managers = (dir?.items ?? []).filter((x: Any) => x.id !== id).map((x: Any) => ({ v: x.id, l: `${x.name}${x.eid ? ` (${x.eid})` : ""}` }));

  const save = (e: FormEvent) => {
    e.preventDefault();
    return run(async () => {
      setErr(""); setOk("");
      const body = { ...f, extras: Object.entries(extras).filter(([, a]) => Number(a) > 0).map(([k, a]) => ({ k, a: Number(a) })) };
      try {
        if (id) await api(`/api/employees/${id}`, "PUT", { ...body, exited: meta.exited });
        else { const j = await api<Any>("/api/employees", "POST", body); if (!j.emailed) alert("Employee added. No invite email was sent (email is off or not configured), so ask them to use First time login."); }
        r.push("/hr/employees");
      } catch (x) { setErr((x as Error).message); window.scrollTo({ top: 0, behavior: "smooth" }); }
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
    try { await api(`/api/employees/${id}`, "DELETE"); r.push("/hr/employees"); } catch (x) { setErr((x as Error).message); }
  });
  const word = f.eid || "DELETE";

  return (
    <>
      <PageHeader title={id ? f.name || "Edit employee" : "Add employee"} subtitle={id ? "Update details, salary structure, reporting line and status." : "The email you enter is the employee's login."}
        actions={<Link href="/hr/employees" className={btnCls("sec")}>Back to employees</Link>} />
      <Msg err={err} ok={ok} />
      <form onSubmit={save} className="space-y-6">
        <Card title="Account and identity">
          <div className="grid gap-4 sm:grid-cols-3">
            {t("name", "Full name *", { required: true })}
            {t("email", "Email (login) *", { type: "email", required: true, disabled: meta.active, hint: meta.active ? "Locked: the employee has activated the account" : undefined })}
            {t("eid", "Employee ID *", { required: true })}
            {t("bioId", "Biometric device number", { hint: "Only if the attendance device uses a different number than the employee ID" })}
            {t("desig", "Designation")}
            {t("loc", "Work location")}
            {t("doj", "Date of joining *", { type: "date", required: true })}
            {t("dob", "Date of birth", { type: "date" })}
            <Sel label="Gender" value={f.gender} onChange={(v) => setF({ ...f, gender: v })} empty="Not given" options={[{ v: "f", l: "Female" }, { v: "m", l: "Male" }, { v: "o", l: "Other" }]} />
            {t("phone", "Mobile", { maxLength: 10 })}
          </div>
          <div className="mt-5 flex items-center gap-4 border-t border-slate-100 pt-5">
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
          </div>
        </Card>

        <Card title="Organisation and access" subtitle="Who this person reports to, and what they can see and approve.">
          <div className="grid gap-4 sm:grid-cols-3">
            {(m?.branches ?? []).length ? <Sel label="Branch" value={f.branch} onChange={(v) => setF({ ...f, branch: v })} options={m.branches.map((b: string) => ({ v: b, l: b }))} empty="No branch" /> : t("branch", "Branch")}
            {(m?.departments ?? []).length ? <Sel label="Department" value={f.dept} onChange={(v) => setF({ ...f, dept: v })} options={m.departments.map((b: string) => ({ v: b, l: b }))} empty="No department" /> : t("dept", "Department")}
            <Sel label="Reports to" value={f.mgr} onChange={(v) => setF({ ...f, mgr: v })} options={managers} empty="No manager" />
            <Sel label="Manager access" value={f.mscope} onChange={(v) => setF({ ...f, mscope: v })} empty="Direct reports only (if any)"
              options={[{ v: "dept", l: "Whole department" }, { v: "branch", l: "Whole branch" }]} />
          </div>
          <div className="mt-4 flex flex-wrap gap-6">
            <Check label="Finance access (sees approved payments and marks them paid)" checked={f.fin} onChange={(e) => setF({ ...f, fin: e.target.checked })} />
            <Check label="Can view team salary" checked={f.seeSal} onChange={(e) => setF({ ...f, seeSal: e.target.checked })} />
          </div>
        </Card>

        <Card title="Statutory and bank details">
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
        </Card>

        <Card title="Monthly salary structure" subtitle="Amounts in rupees. Changes apply to draft payslips; published payslips never change.">
          <div className="grid gap-4 sm:grid-cols-4">
            {t("basic", "Basic", { type: "number", min: 0 })}
            {t("hra", "House rent allowance", { type: "number", min: 0 })}
            {t("ta", "Travel allowance", { type: "number", min: 0 })}
            {t("sp", "Special allowance", { type: "number", min: 0 })}
          </div>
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
              <Check label="ESIC applicable (gross up to Rs 21,000)" checked={f.esic} onChange={(e) => setF({ ...f, esic: e.target.checked })} />
            </div>
            <div className="w-64"><Sel label="Paid" value={f.payFreq} onChange={(v) => setF({ ...f, payFreq: v })} empty="Monthly"
              options={[{ v: "semi", l: "Twice a month (1st-15th, 16th-end)" }, { v: "weekly", l: "Weekly (Monday to Sunday)" }]} /></div>
            <p className="text-sm text-slate-600">Fixed monthly gross <b className="text-slate-900">{inr(gross)}</b> <span className="text-slate-400">| Annual {inr(gross * 12)}</span></p>
          </div>
        </Card>

        <div className="sticky bottom-0 -mx-4 flex gap-3 border-t border-slate-200 bg-white/90 px-4 py-3 backdrop-blur sm:-mx-8 sm:px-8">
          <Btn disabled={busy}>{busy ? "Saving..." : id ? "Save changes" : "Add employee"}</Btn>
          <Btn type="button" variant="sec" onClick={() => r.push("/hr/employees")}>Cancel</Btn>
        </div>
      </form>

      {id && (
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
          <section className="rounded-xl border border-red-200 bg-red-50/40 p-5">
            <h2 className="text-sm font-semibold text-red-800">Delete permanently</h2>
            <p className="mt-1 text-sm text-red-700/80">This removes the employee with all their payslips, requests and attendance, and cannot be undone. If they simply left, use &quot;Mark as left&quot; above.</p>
            <div className="mt-4 flex flex-wrap items-end gap-3">
              <label className="block"><span className="mb-1.5 block text-xs font-medium text-red-800">Type <b>{word}</b> to confirm</span><input value={confirm} onChange={(e) => setConfirm(e.target.value)} className={inputCls + " !w-56"} /></label>
              <Btn type="button" variant="danger" disabled={busy || confirm !== word} onClick={remove}>Delete employee</Btn>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
