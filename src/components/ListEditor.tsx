"use client";
import { useState } from "react";
import { Btn, inputCls } from "./ui";

export default function ListEditor({ items, onChange, placeholder }: { items: string[]; onChange: (v: string[]) => void; placeholder: string }) {
  const [t, setT] = useState("");
  const add = () => { const v = t.trim(); if (v && !items.includes(v)) onChange([...items, v]); setT(""); };
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-2">
        {items.map((x) => (
          <span key={x} className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1 text-sm text-slate-700">
            {x}<button type="button" aria-label={`Remove ${x}`} onClick={() => onChange(items.filter((y) => y !== x))} className="text-slate-400 hover:text-red-600">x</button>
          </span>
        ))}
        {!items.length && <span className="text-sm text-slate-400">None yet</span>}
      </div>
      <div className="flex gap-2">
        <input value={t} onChange={(e) => setT(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} placeholder={placeholder} className={inputCls + " max-w-xs"} />
        <Btn type="button" variant="sec" onClick={add}>Add</Btn>
      </div>
    </div>
  );
}
