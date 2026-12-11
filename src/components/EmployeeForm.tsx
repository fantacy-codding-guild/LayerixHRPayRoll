"use client";
import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "../lib/client";
import { Avatar, Badge, Btn, Card, Check, Input, Msg, PageHeader, btnCls, inputCls } from "./ui";
import { fmtDate, inr } from "../lib/fmt";

const blank = {
  name: "", email: "", eid: "", desig: "", dept: "", loc: "", dob: "", doj: "", phone: "",
  pan: "", aadhaar4: "", uan: "", pfNo: "", esicNo: "", bank: "", acc: "", ifsc: "",
  basic: "", hra: "", ta: "", sp: "", pf: true, esic: false, photo: "",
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

export default function EmployeeForm({ id }: { id?: string }) {
  const r = useRouter();
  const [f, setF] = useState<F>(blank);
  const [meta, setMeta] = useState({ active: false, exited: false, lwd: "" });
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const [busy, setBusy] = useState(false);
  const [lwd, setLwd] = useState(today());
  const [confirm, setConfirm] = useState("");

  useEffect(() => {
    if (!id) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    api<any>(`/api/employees/${id}`).then((e) => {
      const n: Record<string, unknown> = { ...blank };
      for (const k of Object.keys(blank)) if (e[k] !== undefined && e[k] !== null) n[k] = e[k];
      setF(n as F);
      setMeta({ active: !!e.active, exited: !!e.exited, lwd: e.lwd || "" });
    }).catch((x) => setErr(x.message));
  }, [id]);

  const t = (k: Exclude<keyof F, "pf" | "esic" | "photo">, label: string, extra: object = {}) => (
    <Input label={label} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...extra} />
  );
  const gross = ["basic", "hra", "ta", "sp"].reduce((s, k) => s + (Number(f[k as keyof F]) || 0), 0);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(""); setOk("");
    try {
      if (id) await api(`/api/employees/${id}`, "PUT", { ...f, exited: meta.exited });
      else await api("/api/employees", "POST", f);
      r.push("/hr/employees");
    } catch (x) { setErr((x as Error).message); }
    setBusy(false);
  }

  async function status(action: "left" | "rejoin") {
    setBusy(true); setErr(""); setOk("");
    try {
      await api(`/api/employees/${id}/status`, "POST", { action, lwd });
      setMeta({ ...meta, exited: action === "left", lwd: action === "left" ? lwd : "" });
      setOk(action === "left" ? "Marked as left. Login is blocked and payslip history is kept." : "Employee re-activated.");
    } catch (x) { setErr((x as Error).message); }
    setBusy(false);
  }

  async function remove() {
    setBusy(true); setErr("");
    try { await api(`/api/employees/${id}`, "DELETE"); r.push("/hr/employees"); }
    catch (x) { setErr((x as Error).message); setBusy(false); }
  }

  const word = f.eid || "DELETE";

  return (
    <>
      <PageHeader
        title={id ? f.name || "Edit employee" : "Add employee"}
        subtitle={id ? "Update details, salary structure and employment status." : "The email you enter is the employee's login."}
        actions={<Link href="/hr/employees" className={btnCls("sec")}>Back to employees</Link>}
      />
      <Msg err={err} ok={ok} />
      <form onSubmit={save} className="space-y-6">
        <Card title="Account and identity">
          <div className="grid gap-4 sm:grid-cols-3">
            {t("name", "Full name *", { required: true })}
            {t("email", "Email (login) *", { type: "email", required: true, disabled: meta.active, hint: meta.active ? "Locked: the employee has activated the account" : undefined })}
            {t("eid", "Employee ID *", { required: true })}
            {t("desig", "Designation")}
            {t("dept", "Department")}
            {t("loc", "Work location")}
            {t("doj", "Date of joining *", { type: "date", required: true })}
            {t("dob", "Date of birth", { type: "date" })}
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
          <div className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-lg bg-slate-50 px-4 py-3">
            <div className="flex gap-6">
              <Check label="PF applicable" checked={f.pf} onChange={(e) => setF({ ...f, pf: e.target.checked })} />
              <Check label="ESIC applicable (gross up to Rs 21,000)" checked={f.esic} onChange={(e) => setF({ ...f, esic: e.target.checked })} />
            </div>
            <p className="text-sm text-slate-600">Monthly gross <b className="text-slate-900">{inr(gross)}</b> <span className="text-slate-400">| Annual {inr(gross * 12)}</span></p>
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
                <div className="flex items-center gap-3"><Badge tone="slate">Left the company</Badge><span className="text-sm text-slate-600">Last working day {fmtDate(meta.lwd) }</span></div>
                <Btn type="button" variant="sec" disabled={busy} onClick={() => status("rejoin")}>Re-activate employee</Btn>
              </div>
            ) : (
              <div className="flex flex-wrap items-end gap-3">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium text-slate-600">Last working day</span>
                  <input type="date" value={lwd} onChange={(e) => setLwd(e.target.value)} className={inputCls + " !w-48"} />
                </label>
                <Btn type="button" variant="sec" disabled={busy || !lwd} onClick={() => status("left")}>Mark as left the company</Btn>
                <p className="w-full text-xs text-slate-500">Payroll can still be generated for the month of the last working day, then stops.</p>
              </div>
            )}
          </Card>
          <section className="rounded-xl border border-red-200 bg-red-50/40 p-5">
            <h2 className="text-sm font-semibold text-red-800">Delete permanently</h2>
            <p className="mt-1 text-sm text-red-700/80">This removes the employee and all their payslips and cannot be undone. If they simply left, use &quot;Mark as left&quot; above to keep the records.</p>
            <div className="mt-4 flex flex-wrap items-end gap-3">
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium text-red-800">Type <b>{word}</b> to confirm</span>
                <input value={confirm} onChange={(e) => setConfirm(e.target.value)} className={inputCls + " !w-56"} />
              </label>
              <Btn type="button" variant="danger" disabled={busy || confirm !== word} onClick={remove}>Delete employee</Btn>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
