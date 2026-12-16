"use client";
import { FormEvent, useState } from "react";
import { api } from "@/lib/client";
import { Btn, Card, Input, Msg, PageHeader } from "./ui";
import { useSubmit } from "./hooks";

export default function SecurityForm() {
  const [f, setF] = useState({ current: "", password: "", again: "" });
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const { run, busy } = useSubmit();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    return run(async () => {
      setErr(""); setOk("");
      if (f.password !== f.again) return setErr("The new passwords do not match");
      try {
        await api("/api/auth/password", "POST", { current: f.current, password: f.password });
        setF({ current: "", password: "", again: "" });
        setOk("Password changed. Other devices have been signed out.");
      } catch (x) { setErr((x as Error).message); }
    });
  };

  return (
    <>
      <PageHeader title="Security" subtitle="Change your password. All your other sessions are signed out when you do." />
      <div className="max-w-md">
        <Card title="Change password">
          <Msg err={err} ok={ok} />
          <form onSubmit={submit} className="space-y-4">
            <Input label="Current password" type="password" required autoComplete="current-password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} />
            <Input label="New password" type="password" required autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} hint="Minimum 8 characters, with a letter and a number" />
            <Input label="Confirm new password" type="password" required autoComplete="new-password" value={f.again} onChange={(e) => setF({ ...f, again: e.target.value })} />
            <Btn disabled={busy}>{busy ? "Saving..." : "Change password"}</Btn>
          </form>
        </Card>
      </div>
    </>
  );
}
