"use client";
import { useState } from "react";
import { inr } from "@/lib/fmt";
import { breakupRows, esiDue, grossFor, splitGross, type Breakup, type Parts, type PayRules } from "@/lib/salary";
import type { Ex } from "@/lib/payroll";
import { inputCls } from "./ui";

/** This month in Indian time: the rates and limits a breakup uses. */
export const thisMonth = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 7);

/** Earnings, deductions, take-home and CTC, monthly and annual. */
export function SalaryTable({ b, r }: { b: Breakup; r: PayRules }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-4 py-2 text-left font-medium">Component</th><th className="px-4 py-2 text-right font-medium">Monthly</th><th className="px-4 py-2 text-right font-medium">Annual</th></tr></thead>
        <tbody>
          {breakupRows(b, r).map((x, i) => x.kind === "head"
            ? <tr key={i}><td colSpan={3} className="px-4 pb-1 pt-3 text-xs font-semibold text-brand-700">{x.n}</td></tr>
            : <tr key={i} className={x.kind === "total" ? "bg-slate-50 font-semibold text-slate-900" : "text-slate-700"}>
              <td className="px-4 py-1.5">{x.n}</td><td className="px-4 py-1.5 text-right tabular-nums">{inr(x.m)}</td><td className="px-4 py-1.5 text-right tabular-nums">{inr(x.y)}</td></tr>)}
        </tbody>
      </table>
    </div>
  );
}

const KINDS = { gross: "Monthly gross (salary scale)", net: "Monthly take-home", ctc: "Monthly CTC" } as const;
type Kind = keyof typeof KINDS;

/** Type one amount (gross, take-home or CTC) and get Basic, HRA, travel and special from the company's percentages. */
export function SalaryFill({ r, pf, state, gender, ex, onFill }: { r: PayRules; pf: boolean; state?: string; gender?: string; ex?: Ex[]; onFill: (p: Parts, esic: boolean) => void }) {
  const [kind, setKind] = useState<Kind>("gross");
  const [amount, setAmount] = useState("");
  const work = (k: Kind, a: string) => {
    setKind(k); setAmount(a);
    const n = Number(a);
    if (!(n > 0) || n > 10000000) return;
    const m = thisMonth(), p = splitGross(k === "gross" ? n : grossFor(k, n, r, { m, state, gender, ex, pf }), r.split);
    onFill(p, esiDue(p, r, m));
  };
  return (
    <div className="mb-5 rounded-lg bg-brand-50/60 p-4">
      <p className="text-sm font-medium text-slate-900">Know one amount? The rest is worked out.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,16rem)_minmax(0,14rem)]">
        <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">This amount is the</span>
          <select value={kind} onChange={(e) => work(e.target.value as Kind, amount)} className={inputCls}>{Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="block"><span className="mb-1.5 block text-xs font-medium text-slate-600">Amount in rupees</span>
          <input type="number" min={0} max={10000000} value={amount} onChange={(e) => work(kind, e.target.value)} className={inputCls} /></label>
      </div>
      <p className="mt-2 text-xs text-slate-500">Basic {r.split.basic}% of the gross, HRA {r.split.hra}% of Basic, travel {r.split.ta}% of the gross, special allowance the rest. Change the percentages under Settings, Salary structure.</p>
    </div>
  );
}
