"use client";
import { DevicesCard } from "./DevicesCard";
import { FormEvent, useState } from "react";
import { api } from "@/lib/client";
import { Badge, Btn, Card, Input, Msg, PageHeader } from "./ui";
import { useApi, useSubmit, type Any } from "./hooks";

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
      <PageHeader title="Security" subtitle="Your password and two-step login. Changing either signs out your other devices." />
      <div className="grid max-w-4xl gap-6 lg:grid-cols-2">
        <Card title="Change password">
          <Msg err={err} ok={ok} />
          <form onSubmit={submit} className="space-y-4">
            <Input label="Current password" type="password" required autoComplete="current-password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} />
            <Input label="New password" type="password" required autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} hint="Minimum 8 characters, with a letter and a number" />
            <Input label="Confirm new password" type="password" required autoComplete="new-password" value={f.again} onChange={(e) => setF({ ...f, again: e.target.value })} />
            <Btn disabled={busy}>{busy ? "Saving..." : "Change password"}</Btn>
          </form>
        </Card>
        <TwoStep />
        <div className="lg:col-span-2"><DevicesCard /></div>
      </div>
    </>
  );
}

/** Two-step login: password + a 6-digit code from an authenticator app. Needed to release payments. */
export function TwoStep() {
  const { data: s, reload } = useApi<Any>("/api/auth/mfa");
  const [step, setStep] = useState<"" | "pw" | "scan" | "off" | "newrc">("");
  const [f, setF] = useState({ password: "", code: "" });
  const [key, setKey] = useState<{ key: string; uri: string } | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const { run, busy } = useSubmit();

  const go = (fn: () => Promise<void>) => (e: FormEvent) => {
    e.preventDefault();
    return run(async () => { setErr(""); setOk(""); try { await fn(); } catch (x) { setErr((x as Error).message); } });
  };
  const done = (msg: string) => { setStep(""); setF({ password: "", code: "" }); setKey(null); setOk(msg); reload(); };
  if (!s) return <Card title="Two-step login"><p className="text-sm text-slate-500">Loading...</p></Card>;

  return (
    <Card title="Two-step login" subtitle="After your password, enter a code from an app on your phone (Google Authenticator, Microsoft Authenticator, Authy or 1Password).">
      <Msg err={err} ok={ok} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {s.on ? <Badge tone="green">On</Badge> : <Badge tone={s.expected ? "amber" : "slate"}>Off</Badge>}
        {s.on && <span className="text-xs text-slate-500">{s.recoveryLeft} recovery codes left</span>}
      </div>
      {!s.on && s.expected && !step && <p className="mb-4 text-sm text-amber-700">You handle payments: releasing payments and marking salary credited need two-step login.</p>}
      {s.on && !s.thisSession && <p className="mb-4 text-sm text-amber-700">This session was opened before two-step login. Sign out and in again with your code to release payments.</p>}

      {codes.length > 0 && (
        <div className="mb-4 rounded-lg border border-gold-300 bg-gold-50 p-4">
          <p className="mb-2 text-sm font-medium text-slate-800">Recovery codes: save them now (they are shown only once)</p>
          <p className="mb-3 text-xs text-slate-600">Each works once, if you lose your phone. Keep them somewhere safe, away from your phone.</p>
          <div className="grid grid-cols-2 gap-1 font-mono text-sm">{codes.map((c) => <span key={c}>{c}</span>)}</div>
          <Btn variant="sec" className="mt-3" onClick={() => setCodes([])}>I saved them</Btn>
        </div>
      )}

      {!s.on && !step && <Btn onClick={() => setStep("pw")}>Turn on two-step login</Btn>}
      {!s.on && step === "pw" && (
        <form onSubmit={go(async () => { setKey(await api("/api/auth/mfa/setup", "POST", { password: f.password })); setF({ password: "", code: "" }); setStep("scan"); })} className="space-y-4">
          <Input label="Your password" type="password" required autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          <div className="flex gap-2"><Btn disabled={busy}>Continue</Btn><Btn type="button" variant="ghost" onClick={() => setStep("")}>Cancel</Btn></div>
        </form>
      )}
      {!s.on && step === "scan" && key && (
        <form onSubmit={go(async () => { const j = await api<{ codes: string[] }>("/api/auth/mfa/enable", "POST", { code: f.code }); setCodes(j.codes); done("Two-step login is on."); })} className="space-y-4">
          <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-700">
            <li>In the authenticator app, add an account and choose <b>Enter a setup key</b>. (On this phone you can <a href={key.uri} className="text-brand-600 underline">tap here</a> instead.)</li>
            <li>Account: your email. Key: <span className="select-all break-all rounded bg-slate-100 px-1.5 py-0.5 font-mono">{key.key.replace(/(.{4})/g, "$1 ").trim()}</span> (time based).</li>
            <li>Enter the 6-digit code the app shows.</li>
          </ol>
          <Input label="Code from the app" required inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} />
          <div className="flex gap-2"><Btn disabled={busy}>Turn on</Btn><Btn type="button" variant="ghost" onClick={() => done("")}>Cancel</Btn></div>
        </form>
      )}

      {s.on && !step && (
        <div className="flex flex-wrap gap-2">
          <Btn variant="sec" onClick={() => setStep("newrc")}>New recovery codes</Btn>
          <Btn variant="danger" onClick={() => setStep("off")}>Turn off</Btn>
        </div>
      )}
      {s.on && step === "newrc" && (
        <form onSubmit={go(async () => { const j = await api<{ codes: string[] }>("/api/auth/mfa/recovery", "POST", { code: f.code }); setCodes(j.codes); done("New recovery codes made. The old ones no longer work."); })} className="space-y-4">
          <Input label="Code from the app" required inputMode="numeric" autoComplete="one-time-code" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} />
          <div className="flex gap-2"><Btn disabled={busy}>Make new codes</Btn><Btn type="button" variant="ghost" onClick={() => setStep("")}>Cancel</Btn></div>
        </form>
      )}
      {s.on && step === "off" && (
        <form onSubmit={go(async () => { await api("/api/auth/mfa/disable", "POST", f); done("Two-step login is off. Your other devices were signed out."); })} className="space-y-4">
          <Input label="Your password" type="password" required autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          <Input label="Code from the app (or a recovery code)" required autoComplete="one-time-code" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} />
          <div className="flex gap-2"><Btn variant="danger" disabled={busy}>Turn off</Btn><Btn type="button" variant="ghost" onClick={() => setStep("")}>Cancel</Btn></div>
        </form>
      )}
    </Card>
  );
}
