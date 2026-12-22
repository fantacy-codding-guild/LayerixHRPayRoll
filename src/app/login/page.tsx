"use client";
import Link from "next/link";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client";
import { AuthShell, Btn, Input, Msg } from "@/components/ui";
import { useApi, useSubmit } from "@/components/hooks";

export default function Login() {
  const r = useRouter();
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [ticket, setTicket] = useState(""); // set after a correct password on a two-step account
  const [code, setCode] = useState("");
  const { run, busy } = useSubmit();
  const setup = useApi<{ open: boolean }>("/api/auth/signup"); // first-time setup, only until the company exists

  const enter = async (role: string) => {
    r.replace(role === "emp" ? "/me" : "/hr");
    r.refresh();
    await new Promise((res) => setTimeout(res, 1500)); // keep the button locked while the page changes
  };

  const go = (e: FormEvent) => {
    e.preventDefault();
    return run(async () => {
      setErr("");
      try {
        const j = await api<{ role?: string; mfa?: boolean; ticket?: string }>("/api/auth/login", "POST", { email, password: pw });
        if (j.mfa && j.ticket) { setTicket(j.ticket); setPw(""); return; }
        await enter(j.role ?? "emp");
      } catch (x) { setErr((x as Error).message); }
    });
  };

  const verify = (e: FormEvent) => {
    e.preventDefault();
    return run(async () => {
      setErr("");
      try {
        const j = await api<{ role: string }>("/api/auth/mfa", "POST", { ticket, code });
        await enter(j.role);
      } catch (x) {
        const m = (x as Error).message;
        if (/timed out/i.test(m)) { setTicket(""); setCode(""); }
        setErr(m);
      }
    });
  };

  if (ticket) return (
    <AuthShell title="Two-step login" subtitle="Open your authenticator app and enter the 6-digit code for Layerix Payroll.">
      <Msg err={err} />
      <form onSubmit={verify} className="space-y-4">
        <Input label="Code" required autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} hint="Lost your phone? Enter one of your recovery codes instead." />
        <Btn disabled={busy} className="w-full">{busy ? "Checking..." : "Sign in"}</Btn>
      </form>
      <button type="button" onClick={() => { setTicket(""); setCode(""); setErr(""); }} className="mt-4 w-full text-center text-sm text-slate-500 hover:text-slate-700">Back</button>
    </AuthShell>
  );

  return (
    <AuthShell title="Sign in" subtitle="Use the email your HR team registered for you.">
      <Msg err={err} />
      <form onSubmit={go} className="space-y-4">
        <Input label="Email address" type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Input label="Password" type="password" required autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        <div className="text-right text-sm"><Link href="/forgot" className="font-medium text-brand-600 hover:text-brand-700">Forgot password?</Link></div>
        <Btn disabled={busy} className="w-full">{busy ? "Signing in..." : "Sign in"}</Btn>
      </form>
      <div className="mt-5 space-y-2 border-t border-slate-100 pt-4 text-center text-sm text-slate-500">
        <p>Added by HR? <Link href="/activate" className="font-medium text-brand-600 hover:text-brand-700">First time login</Link></p>
        {setup.data?.open && <p>New install? <Link href="/signup" className="font-medium text-brand-600 hover:text-brand-700">Set up Layerix</Link></p>}
      </div>
    </AuthShell>
  );
}
