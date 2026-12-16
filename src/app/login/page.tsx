"use client";
import Link from "next/link";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client";
import { AuthShell, Btn, Input, Msg } from "@/components/ui";
import { useSubmit } from "@/components/hooks";

export default function Login() {
  const r = useRouter();
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const { run, busy } = useSubmit();

  const go = (e: FormEvent) => {
    e.preventDefault();
    return run(async () => {
      setErr("");
      try {
        const j = await api<{ role: string }>("/api/auth/login", "POST", { email, password: pw });
        r.replace(j.role === "emp" ? "/me" : "/hr");
        r.refresh();
        await new Promise((res) => setTimeout(res, 1500)); // keep the button locked while the page changes
      } catch (x) { setErr((x as Error).message); }
    });
  };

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
        <p>Setting up a new company? <Link href="/signup" className="font-medium text-brand-600 hover:text-brand-700">Create HR account</Link></p>
      </div>
    </AuthShell>
  );
}
