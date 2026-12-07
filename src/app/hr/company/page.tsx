"use client";
import { FormEvent, useEffect, useState } from "react";
import { api } from "../.././../lib/client";
import { Btn, Card, Msg } from "../../../components/ui";
import { CompanyFields, emptyCo } from "../../../components/CompanyFields";

export default function CompanyPage() {
  const [co, setCo] = useState(emptyCo);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");

  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    api<any>("/api/company")
      .then((c) => {
        const n: Record<string, unknown> = { ...emptyCo };
        for (const k of Object.keys(emptyCo))
          if (c[k] !== undefined && c[k] !== null)
            n[k] = typeof c[k] === "boolean" ? c[k] : String(c[k]);
        setCo(n as typeof emptyCo);
      })
      .catch((e) => setErr(e.message));
  }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    setErr("");
    setOk("");
    try {
      await api("/api/company", "PUT", co);
      setOk("Saved. New payslips will use the updated dates.");
    } catch (x) {
      setErr((x as Error).message);
    }
  }

  return (
    <form onSubmit={save}>
      <Card title="Company details & payroll dates">
        <Msg err={err} ok={ok} />
        <CompanyFields v={co} set={setCo} />
        <div className="mt-4">
          <Btn>Save</Btn>
        </div>
      </Card>
    </form>
  );
}
