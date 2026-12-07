"use client";
import Link from "next/link";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "../../lib/client";
import { AuthShell, Btn, Input, Msg } from "../../components/ui";

export default function Login() {
  const r = useRouter();
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function go(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const j = await api<{ role: string }>("/api/auth/login", "POST", {
        email,
        password: pw,
      });
      r.replace(j.role === "hr" ? "/hr" : "/me");
      r.refresh();
    } catch (x) {
      setErr((x as Error).message);
    }
    setBusy(false);
  }

  return (
    <AuthShell title="Payroll login">
      <Msg err={err} />
      <form onSubmit={go} className="space-y-3">
        <Input
          label="Email"
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Input
          label="Password"
          type="password"
          required
          value={pw}
          onChange={(e) => setPw(e.target.value)}
        />
        <Btn disabled={busy} className="w-full">
          {busy ? "Logging in..." : "Log in"}
        </Btn>
      </form>
      <div className="mt-4 space-y-1 text-center text-sm">
        <p>
          <Link href="/forgot" className="text-indigo-600">
            Forgot password?
          </Link>
        </p>
        <p>
          Added by HR?{" "}
          <Link href="/activate" className="text-indigo-600">
            First time login
          </Link>
        </p>
        <p>
          Setting up the company?{" "}
          <Link href="/signup" className="text-indigo-600">
            HR sign up
          </Link>
        </p>
      </div>
    </AuthShell>
  );
}
