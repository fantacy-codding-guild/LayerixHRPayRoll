"use client";
import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "../lib/client";
import { Btn, Card, Check, Input, Msg } from "./ui";
import { money } from "../lib/fmt";

const blank = {
  name: "",
  email: "",
  eid: "",
  desig: "",
  dept: "",
  doj: "",
  phone: "",
  pan: "",
  aadhaar4: "",
  uan: "",
  pfNo: "",
  esicNo: "",
  bank: "",
  acc: "",
  ifsc: "",
  basic: "",
  hra: "",
  ta: "",
  sp: "",
  pf: true,
  esic: false,
  photo: "",
};
type F = typeof blank;

// Resize to 96x96 JPEG in the browser (~3-4 KB) so MongoDB free tier isn't wasted
async function shrink(file: File) {
  const bmp = await createImageBitmap(file);
  const c = document.createElement("canvas");
  c.width = c.height = 96;
  const m = Math.min(bmp.width, bmp.height);
  c.getContext("2d")!.drawImage(
    bmp,
    (bmp.width - m) / 2,
    (bmp.height - m) / 2,
    m,
    m,
    0,
    0,
    96,
    96,
  );
  return c.toDataURL("image/jpeg", 0.7);
}

export default function EmployeeForm({ id }: { id?: string }) {
  const r = useRouter();
  const [f, setF] = useState<F>(blank);
  const [meta, setMeta] = useState({ active: false, exited: false });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!id) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    api<any>(`/api/employees/${id}`)
      .then((e) => {
        const n: Record<string, unknown> = { ...blank };
        for (const k of Object.keys(blank))
          if (e[k] !== undefined && e[k] !== null) n[k] = e[k];
        setF(n as F);
        setMeta({ active: !!e.active, exited: !!e.exited });
      })
      .catch((x) => setErr(x.message));
  }, [id]);

  const t = (
    k: Exclude<keyof F, "pf" | "esic" | "photo">,
    label: string,
    extra: object = {},
  ) => (
    <Input
      label={label}
      value={f[k]}
      onChange={(e) => setF({ ...f, [k]: e.target.value })}
      {...extra}
    />
  );
  const gross = ["basic", "hra", "ta", "sp"].reduce(
    (s, k) => s + (Number(f[k as keyof F]) || 0),
    0,
  );

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      if (id)
        await api(`/api/employees/${id}`, "PUT", { ...f, exited: meta.exited });
      else await api("/api/employees", "POST", f);
      r.push("/hr");
    } catch (x) {
      setErr((x as Error).message);
    }
    setBusy(false);
  }

  async function setExit(exited: boolean) {
    if (
      exited &&
      !confirm("Block this employee's login? Payslip history is kept.")
    )
      return;
    setBusy(true);
    try {
      if (exited) await api(`/api/employees/${id}`, "DELETE");
      else await api(`/api/employees/${id}`, "PUT", { ...f, exited: false });
      r.push("/hr");
    } catch (x) {
      setErr((x as Error).message);
    }
    setBusy(false);
  }

  return (
    <form onSubmit={save}>
      <h1 className="mb-3 text-xl font-bold">
        {id ? "Edit employee" : "Add employee"}
      </h1>
      <Msg err={err} />
      <Card title="Login & identity">
        <div className="grid gap-3 sm:grid-cols-3">
          {t("name", "Full name *", { required: true })}
          {t("email", "Email (employee logs in with this) *", {
            type: "email",
            required: true,
            disabled: meta.active,
            hint: meta.active
              ? "Locked: employee has activated the account"
              : undefined,
          })}
          {t("eid", "Employee ID *", { required: true })}
          {t("desig", "Designation")}
          {t("dept", "Department")}
          {t("doj", "Date of joining *", { type: "date", required: true })}
          {t("phone", "Mobile", { maxLength: 10 })}
          <div className="flex items-center gap-3">
            {f.photo && (
              /* eslint-disable-next-line @next/next/no-img-element */ <img
                src={f.photo}
                alt=""
                className="h-14 w-14 rounded-full object-cover"
              />
            )}
            <label className="text-sm">
              <span className="mb-1 block font-medium text-gray-700">
                Photo (optional)
              </span>
              <input
                type="file"
                accept="image/*"
                onChange={async (e) => {
                  const x = e.target.files?.[0];
                  if (x) setF({ ...f, photo: await shrink(x) });
                }}
              />
            </label>
            {f.photo && (
              <button
                type="button"
                className="text-xs text-red-600"
                onClick={() => setF({ ...f, photo: "" })}
              >
                Remove
              </button>
            )}
          </div>
        </div>
      </Card>
      <Card title="Statutory & bank">
        <div className="grid gap-3 sm:grid-cols-3">
          {t("pan", "PAN", { maxLength: 10 })}
          {t("aadhaar4", "Aadhaar (last 4 digits only)", {
            maxLength: 4,
            inputMode: "numeric",
          })}
          {t("uan", "UAN (12 digits)", { maxLength: 12 })}
          {t("pfNo", "PF account number")}
          {t("esicNo", "ESIC number")}
          <div />
          {t("bank", "Bank name")}
          {t("acc", "Account number", { inputMode: "numeric" })}
          {t("ifsc", "IFSC", { maxLength: 11 })}
        </div>
      </Card>
      <Card title="Monthly salary structure (Rs)">
        <div className="grid gap-3 sm:grid-cols-4">
          {t("basic", "Basic", { type: "number", min: 0 })}
          {t("hra", "House Rent Allowance", { type: "number", min: 0 })}
          {t("ta", "Travel Allowance", { type: "number", min: 0 })}
          {t("sp", "Special Allowance", { type: "number", min: 0 })}
        </div>
        <p className="mt-2 text-sm text-gray-600">
          Monthly gross: <b>{money(gross)}</b>
        </p>
        <div className="mt-3 flex gap-6">
          <Check
            label="PF applicable"
            checked={f.pf}
            onChange={(e) => setF({ ...f, pf: e.target.checked })}
          />
          <Check
            label="ESIC applicable (gross up to Rs 21,000)"
            checked={f.esic}
            onChange={(e) => setF({ ...f, esic: e.target.checked })}
          />
        </div>
        <p className="mt-2 text-xs text-gray-500">
          Salary changes apply to draft payslips. Published payslips never
          change.
        </p>
      </Card>
      <div className="flex gap-3">
        <Btn disabled={busy}>{busy ? "Saving..." : "Save"}</Btn>
        <Btn type="button" variant="sec" onClick={() => r.push("/hr")}>
          Cancel
        </Btn>
        {id && !meta.exited && (
          <Btn
            type="button"
            variant="danger"
            className="ml-auto"
            onClick={() => setExit(true)}
          >
            Mark as exited
          </Btn>
        )}
        {id && meta.exited && (
          <Btn
            type="button"
            variant="sec"
            className="ml-auto"
            onClick={() => setExit(false)}
          >
            Re-activate
          </Btn>
        )}
      </div>
    </form>
  );
}
