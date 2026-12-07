"use client";
import Link from "next/link";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "../../lib/client";
import { Btn, Card, Input, Msg } from "../../components/ui";
import { CompanyFields, emptyCo } from "../../components/CompanyFields";

export default function Signup() {
  const r = useRouter();
  const [co, setCo] = useState(emptyCo);
  const [hr, setHr] = useState({ hrName: "", email: "", password: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function go(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await api("/api/auth/signup", "POST", { ...co, ...hr });
      r.replace("/hr");
      r.refresh();
    } catch (x) {
      setErr((x as Error).message);
    }
    setBusy(false);
  }

  return (
    <div className="mx-auto max-w-3xl p-4">
      <h1 className="my-4 text-2xl font-bold">Set up company payroll</h1>
      <Msg err={err} />
      <form onSubmit={go}>
        <Card title="Company details">
          <CompanyFields v={co} set={setCo} />
        </Card>
        <Card title="HR admin account">
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Your name *"
              required
              value={hr.hrName}
              onChange={(e) => setHr({ ...hr, hrName: e.target.value })}
            />
            <Input
              label="Email *"
              type="email"
              required
              value={hr.email}
              onChange={(e) => setHr({ ...hr, email: e.target.value })}
            />
            <Input
              label="Password *"
              type="password"
              required
              value={hr.password}
              onChange={(e) => setHr({ ...hr, password: e.target.value })}
              hint="Min 8 characters, with a letter and a number"
            />
          </div>
        </Card>
        <Btn disabled={busy}>{busy ? "Creating..." : "Create account"}</Btn>
        <Link href="/login" className="ml-4 text-sm text-indigo-600">
          Already have an account?
        </Link>
      </form>
    </div>
  );
}
