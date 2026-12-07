"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../../lib/client";
import { Btn, Card, Msg, inputCls } from "../../../components/ui";
import { money, monthName } from "../../../lib/fmt";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Slip = any;

const prevMonth = () => {
  const n = new Date();
  return new Date(Date.UTC(n.getFullYear(), n.getMonth() - 1, 1))
    .toISOString()
    .slice(0, 7);
};

export default function Payroll() {
  const [m, setM] = useState(prevMonth());
  const [data, setData] = useState<{ slips: Slip[]; total: number }>({
    slips: [],
    total: 0,
  });
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const [pay, setPay] = useState("");
  const [pf, setPf] = useState("");

  const load = useCallback(async () => {
    try {
      setData(await api(`/api/payroll?m=${m}`));
    } catch (e) {
      setMsg({ err: (e as Error).message, ok: "" });
    }
  }, [m]);
  useEffect(() => {
    load();
  }, [load]);

  async function run(fn: () => Promise<unknown>, done: string) {
    setMsg({ err: "", ok: "" });
    try {
      await fn();
      setMsg({ err: "", ok: done });
      await load();
    } catch (e) {
      setMsg({ err: (e as Error).message, ok: "" });
    }
  }
  const bulk = (b: object, done: string) =>
    run(() => api("/api/payroll/bulk", "POST", { m, ...b }), done);
  const missing = data.total - data.slips.length;

  return (
    <>
      <Card
        title={`Payroll — ${monthName(m)}`}
        right={
          <input
            type="month"
            value={m}
            onChange={(e) => setM(e.target.value)}
            className={inputCls + " !w-44"}
          />
        }
      >
        <Msg err={msg.err} ok={msg.ok} />
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <Btn
            onClick={() =>
              run(async () => {
                const r = await api<{ created: number }>(
                  "/api/payroll",
                  "POST",
                  { m },
                );
                setMsg({ err: "", ok: `${r.created} payslip(s) generated` });
              }, "")
            }
            disabled={missing <= 0 && data.slips.length > 0}
          >
            Generate payslips
            {missing > 0 && data.slips.length ? ` (${missing} missing)` : ""}
          </Btn>
          <Btn
            variant="sec"
            onClick={() =>
              bulk({ pub: true }, "All payslips published to employees")
            }
          >
            Publish all
          </Btn>
          <Btn
            variant="sec"
            onClick={() => bulk({ pub: false }, "All payslips unpublished")}
          >
            Unpublish all
          </Btn>
          <Link
            href="/hr/payroll/import"
            className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700"
          >
            Import attendance &amp; payments (CSV)
          </Link>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="flex items-end gap-2">
            <label className="text-sm">
              <span className="mb-1 block font-medium">Salary credit date</span>
              <input
                type="date"
                value={pay}
                onChange={(e) => setPay(e.target.value)}
                className={inputCls}
              />
            </label>
            <Btn
              variant="sec"
              disabled={!pay}
              onClick={() =>
                bulk({ payDate: pay }, "Salary date updated for all")
              }
            >
              Set date
            </Btn>
            <Btn
              variant="sec"
              onClick={() => bulk({ paid: true }, "Marked all as credited")}
            >
              Mark credited
            </Btn>
          </div>
          <div className="flex items-end gap-2">
            <label className="text-sm">
              <span className="mb-1 block font-medium">PF deposit date</span>
              <input
                type="date"
                value={pf}
                onChange={(e) => setPf(e.target.value)}
                className={inputCls}
              />
            </label>
            <Btn
              variant="sec"
              disabled={!pf}
              onClick={() => bulk({ pfDate: pf }, "PF date updated for all")}
            >
              Set date
            </Btn>
            <Btn
              variant="sec"
              onClick={() =>
                bulk({ pfDone: true }, "Marked all PF as deposited")
              }
            >
              Mark deposited
            </Btn>
          </div>
        </div>
      </Card>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b text-gray-500">
              <tr>
                <th className="p-1">Employee</th>
                <th>Work days</th>
                <th>LOP</th>
                <th>CL</th>
                <th>ML</th>
                <th>Advance</th>
                <th>Prof. tax</th>
                <th className="text-right">Gross</th>
                <th className="text-right">PF</th>
                <th className="text-right">Net</th>
                <th>Salary date</th>
                <th>Cr.</th>
                <th>PF date</th>
                <th>Dep.</th>
                <th>Pub.</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.slips.map((s) => (
                <Row key={s._id} s={s} reload={load} setMsg={setMsg} />
              ))}
              {!data.slips.length && (
                <tr>
                  <td colSpan={16} className="p-6 text-center text-gray-500">
                    No payslips for this month. Click “Generate payslips”.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-gray-500">
          Edit attendance/advance/tax, then Save (amounts recalculate).
          Published payslips are locked: untick “Pub.” to edit, then publish
          again.
        </p>
      </Card>
    </>
  );
}

function Row({
  s,
  reload,
  setMsg,
}: {
  s: Slip;
  reload: () => void;
  setMsg: (m: { err: string; ok: string }) => void;
}) {
  const [f, setF] = useState({
    wd: String(s.wd),
    lop: String(s.lop || 0),
    cl: String(s.cl || 0),
    ml: String(s.ml || 0),
    adv: String(s.adv || 0),
    ptax: String(s.ptax || 0),
    payDate: s.payDate || "",
    paid: !!s.paid,
    pfDate: s.pfDate || "",
    pfDone: !!s.pfDone,
    pub: !!s.pub,
  });
  const num = (k: "wd" | "lop" | "cl" | "ml" | "adv" | "ptax", w = "w-14") => (
    <td>
      <input
        className={`${w} rounded border px-1 py-0.5 disabled:bg-gray-100`}
        type="number"
        min={0}
        step="0.5"
        disabled={s.pub && f.pub}
        value={f[k]}
        onChange={(e) => setF({ ...f, [k]: e.target.value })}
      />
    </td>
  );

  async function save() {
    try {
      await api(`/api/payroll/${s._id}`, "PUT", {
        wd: Number(f.wd),
        lop: Number(f.lop),
        cl: Number(f.cl),
        ml: Number(f.ml),
        adv: Number(f.adv),
        ptax: Number(f.ptax),
        payDate: f.payDate,
        paid: f.paid,
        pfDate: f.pfDate,
        pfDone: f.pfDone,
        pub: f.pub,
      });
      setMsg({ err: "", ok: `Saved ${s.uid?.name}` });
      reload();
    } catch (e) {
      setMsg({ err: (e as Error).message, ok: "" });
    }
  }

  return (
    <tr className="border-b align-middle">
      <td className="p-1 whitespace-nowrap">
        {s.uid?.name}
        <div className="text-gray-400">{s.uid?.eid}</div>
      </td>
      {num("wd")}
      {num("lop")}
      {num("cl")}
      {num("ml")}
      {num("adv", "w-20")}
      {num("ptax", "w-16")}
      <td className="text-right">{money(s.gross)}</td>
      <td className="text-right">{money(s.pfE)}</td>
      <td className="text-right font-semibold">{money(s.net)}</td>
      <td>
        <input
          type="date"
          className="rounded border px-1 py-0.5"
          value={f.payDate}
          onChange={(e) => setF({ ...f, payDate: e.target.value })}
        />
      </td>
      <td>
        <input
          type="checkbox"
          checked={f.paid}
          onChange={(e) => setF({ ...f, paid: e.target.checked })}
        />
      </td>
      <td>
        <input
          type="date"
          className="rounded border px-1 py-0.5"
          value={f.pfDate}
          onChange={(e) => setF({ ...f, pfDate: e.target.value })}
        />
      </td>
      <td>
        <input
          type="checkbox"
          checked={f.pfDone}
          onChange={(e) => setF({ ...f, pfDone: e.target.checked })}
        />
      </td>
      <td>
        <input
          type="checkbox"
          checked={f.pub}
          onChange={(e) => setF({ ...f, pub: e.target.checked })}
        />
      </td>
      <td className="space-x-2 whitespace-nowrap">
        <button
          onClick={save}
          className="rounded bg-indigo-600 px-2 py-1 text-white"
        >
          Save
        </button>
        <a href={`/api/slips/${s._id}/pdf`} className="text-indigo-600">
          PDF
        </a>
      </td>
    </tr>
  );
}
