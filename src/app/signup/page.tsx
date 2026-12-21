"use client";
import Link from "next/link";
import Script from "next/script";
import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client";
import { AuthShell, Btn, Input, Msg } from "@/components/ui";
import { useApi, useSubmit, type Any } from "@/components/hooks";
import { CompanyFields, emptyCo } from "@/components/CompanyFields";

declare global { interface Window { onLayerixCaptcha?: (t: string) => void } }

// Two steps: details (+ robot check when configured) -> the 6-digit code emailed to you. The company is created only
// once the code is entered, so every account belongs to a real inbox.
export default function Signup() {
  const r = useRouter();
  const gate = useApi<Any>("/api/auth/signup");
  const [co, setCo] = useState(emptyCo);
  const [hr, setHr] = useState({ hrName: "", email: "", password: "" });
  const [step, setStep] = useState<"form" | "code">("form");
  const [otp, setOtp] = useState("");
  const [captcha, setCaptcha] = useState("");
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const { run, busy } = useSubmit();
  useEffect(() => { window.onLayerixCaptcha = (t) => setCaptcha(t); return () => { delete window.onLayerixCaptcha; }; }, []);

  const send = (e?: FormEvent) => {
    e?.preventDefault();
    return run(async () => {
      setErr(""); setNote("");
      try {
        await api("/api/auth/signup", "POST", { ...co, ...hr, captcha: captcha || undefined });
        setStep("code"); setNote(`We sent a 6-digit code to ${hr.email}. It is valid for 15 minutes.`);
      } catch (x) { setErr((x as Error).message); }
    });
  };
  const verify = (e: FormEvent) => {
    e.preventDefault();
    return run(async () => {
      setErr("");
      try {
        await api("/api/auth/signup/verify", "POST", { email: hr.email, otp });
        r.replace("/hr"); r.refresh();
        await new Promise((res) => setTimeout(res, 1500));
      } catch (x) { setErr((x as Error).message); }
    });
  };

  if (gate.data && !gate.data.open) {
    return (
      <AuthShell title="Signup is closed" subtitle={gate.data.why}>
        <Link href="/login" className="text-sm font-medium text-brand-600 hover:text-brand-700">Go to sign in</Link>
      </AuthShell>
    );
  }

  if (step === "code") {
    return (
      <AuthShell title="Check your email" subtitle="Enter the code to create your company.">
        <Msg err={err} ok={note} />
        <form onSubmit={verify} className="space-y-4">
          <Input label="6-digit code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))} />
          <div className="flex flex-wrap items-center gap-4">
            <Btn disabled={busy || otp.length !== 6}>{busy ? "Creating..." : "Create my company"}</Btn>
            <button type="button" disabled={busy} onClick={() => send()} className="text-sm font-medium text-brand-600 hover:text-brand-700">Send a new code</button>
            <button type="button" onClick={() => { setStep("form"); setErr(""); setNote(""); }} className="text-sm text-slate-500 hover:text-slate-700">Change details</button>
          </div>
        </form>
      </AuthShell>
    );
  }

  return (
    <AuthShell wide title="Set up your company" subtitle="Enter the company details and create the first HR administrator account. We'll email you a code to confirm the address.">
      <Msg err={err} />
      <form onSubmit={send} className="space-y-6">
        <CompanyFields v={co} set={setCo} />
        <fieldset>
          <legend className="mb-3 border-b border-slate-100 pb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">HR administrator</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Your name *" required value={hr.hrName} onChange={(e) => setHr({ ...hr, hrName: e.target.value })} />
            <Input label="Work email *" type="email" required value={hr.email} onChange={(e) => setHr({ ...hr, email: e.target.value })} />
            <Input label="Password *" type="password" required value={hr.password} onChange={(e) => setHr({ ...hr, password: e.target.value })} hint="Minimum 8 characters, with a letter and a number" />
          </div>
        </fieldset>
        {gate.data?.siteKey && (
          <>
            <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer />
            <div className="cf-turnstile" data-sitekey={gate.data.siteKey} data-callback="onLayerixCaptcha" />
          </>
        )}
        <div className="flex items-center gap-4">
          <Btn disabled={busy || !gate.data || (!!gate.data.siteKey && !captcha)}>{busy ? "Sending code..." : "Continue"}</Btn>
          <Link href="/login" className="text-sm font-medium text-brand-600 hover:text-brand-700">Already have an account?</Link>
        </div>
      </form>
    </AuthShell>
  );
}
