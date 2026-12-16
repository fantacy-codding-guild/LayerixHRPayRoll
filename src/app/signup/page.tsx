"use client";
import Link from "next/link";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client";
import { AuthShell, Btn, Input, Msg } from "@/components/ui";
import { useSubmit } from "@/components/hooks";
import { CompanyFields, emptyCo } from "@/components/CompanyFields";

export default function Signup() {
  const r = useRouter();
  const [co, setCo] = useState(emptyCo);
  const [hr, setHr] = useState({ hrName: "", email: "", password: "" });
  const [err, setErr] = useState("");
  const { run, busy } = useSubmit();

  const go = (e: FormEvent) => {
    e.preventDefault();
    return run(async () => {
      setErr("");
      try {
        await api("/api/auth/signup", "POST", { ...co, ...hr });
        r.replace("/hr");
        r.refresh();
        await new Promise((res) => setTimeout(res, 1500));
      } catch (x) { setErr((x as Error).message); }
    });
  };

  return (
    <AuthShell wide title="Set up your company" subtitle="Enter the company details and create the first HR administrator account.">
      <Msg err={err} />
      <form onSubmit={go} className="space-y-6">
        <CompanyFields v={co} set={setCo} />
        <fieldset>
          <legend className="mb-3 border-b border-slate-100 pb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">HR administrator</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Your name *" required value={hr.hrName} onChange={(e) => setHr({ ...hr, hrName: e.target.value })} />
            <Input label="Email *" type="email" required value={hr.email} onChange={(e) => setHr({ ...hr, email: e.target.value })} />
            <Input label="Password *" type="password" required value={hr.password} onChange={(e) => setHr({ ...hr, password: e.target.value })} hint="Minimum 8 characters, with a letter and a number" />
          </div>
        </fieldset>
        <div className="flex items-center gap-4">
          <Btn disabled={busy}>{busy ? "Creating..." : "Create account"}</Btn>
          <Link href="/login" className="text-sm font-medium text-brand-600 hover:text-brand-700">Already have an account?</Link>
        </div>
      </form>
    </AuthShell>
  );
}
