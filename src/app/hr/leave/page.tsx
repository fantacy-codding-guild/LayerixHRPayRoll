"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { Btn, Card, Check, Input, Msg, PageHeader, inputCls } from "@/components/ui";
import { useSubmit, type Any } from "@/components/hooks";
import { fmtDate } from "@/lib/fmt";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const PAY = [["cl", "Paid, shown as Casual leave"], ["ml", "Paid, shown as Medical leave"], ["none", "Paid, no column"], ["lop", "Unpaid (loss of pay)"]];

export default function Page() {
  const [s, setS] = useState<Any>(null);
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const { run, busy } = useSubmit();
  const [h, setH] = useState({ d: "", n: "", br: "" });

  useEffect(() => { api("/api/settings").then(setS).catch((e) => setMsg({ err: e.message, ok: "" })); }, []);
  if (!s) return <Msg err={msg.err} />;

  const save = (keys: string[], label: string) => run(async () => {
    setMsg({ err: "", ok: "" });
    try {
      const body: Any = {}; for (const k of keys) body[k] = s[k];
      await api("/api/settings", "PUT", JSON.parse(JSON.stringify(body)));
      setMsg({ err: "", ok: `${label} saved.` });
    } catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });
  const types: Any[] = s.leaveTypes?.length ? s.leaveTypes : [{ c: "CL", n: "Casual leave", q: 12, p: "cl" }, { c: "ML", n: "Medical leave", q: 6, p: "ml" }, { c: "LOP", n: "Leave without pay", q: 365, p: "lop" }];
  const hols: Any[] = [...(s.holidays ?? [])].sort((a, b) => a.d.localeCompare(b.d));
  const pol = s.policy ?? {};
  const setPol = (k: string, v: string) => setS({ ...s, policy: { ...pol, [k]: v } });

  return (
    <>
      <PageHeader title="Leave and holidays" subtitle="Leave types, weekly offs, the holiday calendar and attendance rules." />
      <Msg err={msg.err} ok={msg.ok} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Weekly offs" subtitle="Not counted as working days">
          <div className="flex flex-wrap gap-4">{DAYS.map((d, i) => <Check key={d} label={d} checked={(s.weeklyOff ?? [0]).includes(i)} onChange={(e) => setS({ ...s, weeklyOff: e.target.checked ? [...(s.weeklyOff ?? [0]), i] : (s.weeklyOff ?? [0]).filter((x: number) => x !== i) })} />)}</div>
          <div className="mt-4"><Btn disabled={busy} onClick={() => save(["weeklyOff"], "Weekly offs")}>Save</Btn></div>
        </Card>

        <Card title="Rules" subtitle="Attendance and request policy">
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Employee can mark attendance (days back)" type="number" value={pol.attDays ?? 2} onChange={(e) => setPol("attDays", e.target.value)} />
            <Input label="Manager can fill missed days (days back)" type="number" value={pol.mgrDays ?? 7} onChange={(e) => setPol("mgrDays", e.target.value)} />
            <Input label="Reimbursement claim window (days)" type="number" value={pol.claimDays ?? 30} onChange={(e) => setPol("claimDays", e.target.value)} />
            <Input label="Bill number required above (Rs)" type="number" value={pol.billAbove ?? 500} onChange={(e) => setPol("billAbove", e.target.value)} />
            <Input label="Maximum loan (x monthly gross)" type="number" value={pol.loanMultiple ?? 3} onChange={(e) => setPol("loanMultiple", e.target.value)} />
            <Input label="Maximum repayment (months)" type="number" value={pol.loanMonths ?? 24} onChange={(e) => setPol("loanMonths", e.target.value)} />
          </div>
          <div className="mt-4"><Btn disabled={busy} onClick={() => save(["policy"], "Rules")}>Save rules</Btn></div>
        </Card>
      </div>

      <Card className="mt-6" title="Leave types" subtitle="The pay column decides how approved leave appears on the payslip">
        <div className="space-y-3">
          {types.map((t, i) => (
            <div key={i} className="grid items-end gap-3 sm:grid-cols-12">
              <div className="sm:col-span-2"><Input label="Code" value={t.c} onChange={(e) => { const n = [...types]; n[i] = { ...t, c: e.target.value.toUpperCase() }; setS({ ...s, leaveTypes: n }); }} /></div>
              <div className="sm:col-span-4"><Input label="Name" value={t.n} onChange={(e) => { const n = [...types]; n[i] = { ...t, n: e.target.value }; setS({ ...s, leaveTypes: n }); }} /></div>
              <div className="sm:col-span-2"><Input label="Days per year" type="number" value={t.q} onChange={(e) => { const n = [...types]; n[i] = { ...t, q: e.target.value }; setS({ ...s, leaveTypes: n }); }} /></div>
              <label className="block sm:col-span-3"><span className="mb-1.5 block text-xs font-medium text-slate-600">Pay</span>
                <select value={t.p} onChange={(e) => { const n = [...types]; n[i] = { ...t, p: e.target.value }; setS({ ...s, leaveTypes: n }); }} className={inputCls}>{PAY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
              <button type="button" onClick={() => setS({ ...s, leaveTypes: types.filter((_, j) => j !== i) })} className="pb-2 text-sm font-medium text-red-600 sm:col-span-1">Remove</button>
            </div>
          ))}
        </div>
        <div className="mt-4 flex gap-3">
          <Btn variant="sec" type="button" onClick={() => setS({ ...s, leaveTypes: [...types, { c: "", n: "", q: 0, p: "none" }] })}>Add leave type</Btn>
          <Btn disabled={busy} onClick={() => save(["leaveTypes"], "Leave types")}>Save leave types</Btn>
        </div>
      </Card>

      <Card className="mt-6" flush title="Holiday calendar" subtitle="Leave the branch empty to apply to everyone">
        <div className="grid items-end gap-3 border-b border-slate-100 p-5 sm:grid-cols-12">
          <div className="sm:col-span-3"><Input label="Date" type="date" value={h.d} onChange={(e) => setH({ ...h, d: e.target.value })} /></div>
          <div className="sm:col-span-4"><Input label="Holiday name" value={h.n} onChange={(e) => setH({ ...h, n: e.target.value })} /></div>
          <label className="block sm:col-span-3"><span className="mb-1.5 block text-xs font-medium text-slate-600">Branch</span>
            <select value={h.br} onChange={(e) => setH({ ...h, br: e.target.value })} className={inputCls}><option value="">All branches</option>{(s.branches ?? []).map((b: string) => <option key={b}>{b}</option>)}</select></label>
          <div className="sm:col-span-2"><Btn type="button" className="w-full" disabled={!h.d || !h.n} onClick={() => { setS({ ...s, holidays: [...(s.holidays ?? []), h] }); setH({ d: "", n: "", br: "" }); }}>Add</Btn></div>
        </div>
        {hols.map((x) => (
          <div key={x.d + x.n} className="flex items-center justify-between border-b border-slate-100 px-5 py-2.5 text-sm last:border-0">
            <span><b className="text-slate-900">{fmtDate(x.d)}</b> <span className="text-slate-600">{x.n}</span> {x.br && <span className="text-xs text-slate-400">({x.br})</span>}</span>
            <button type="button" onClick={() => setS({ ...s, holidays: s.holidays.filter((y: Any) => !(y.d === x.d && y.n === x.n)) })} className="text-xs font-medium text-red-600">Remove</button>
          </div>
        ))}
        <div className="p-5"><Btn disabled={busy} onClick={() => save(["holidays"], "Holidays")}>Save holiday calendar</Btn></div>
      </Card>
    </>
  );
}
