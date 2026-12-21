"use client";
import { MfaPolicyCard } from "@/components/MfaPolicyCard";
import { FormEvent, useEffect, useState } from "react";
import { api } from "@/lib/client";
import { Btn, Card, Msg, PageHeader } from "@/components/ui";
import { CompanyFields, emptyCo } from "@/components/CompanyFields";
import { BrandingCard } from "@/components/BrandingCard";
import { DataCard } from "@/components/DataCard";

export default function CompanyPage() {
  const [co, setCo] = useState(emptyCo);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");

  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    api<any>("/api/company").then((c) => {
      const n: Record<string, unknown> = { ...emptyCo };
      for (const k of Object.keys(emptyCo)) if (c[k] !== undefined && c[k] !== null) n[k] = typeof c[k] === "boolean" ? c[k] : String(c[k]);
      setCo(n as typeof emptyCo);
    }).catch((e) => setErr(e.message));
  }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    setErr(""); setOk("");
    try { await api("/api/company", "PUT", co); setOk("Company details saved. New payslips use the updated rules; existing payslips are not changed."); window.scrollTo({ top: 0, behavior: "smooth" }); }
    catch (x) { setErr((x as Error).message); }
  }

  return (
    <>
      <PageHeader title="Company" subtitle="Details printed on payslips, plus the rules payroll uses." />
      <Msg err={err} ok={ok} />
      <form onSubmit={save}>
        <Card><CompanyFields v={co} set={setCo} /></Card>
        <div className="mt-6"><Btn>Save company details</Btn></div>
      </form>
      <div className="mt-8"><BrandingCard /></div>
      <div className="mt-8"><MfaPolicyCard /></div>
      <div className="mt-8"><DataCard companyName={String(co.name ?? "")} /></div>
    </>
  );
}
