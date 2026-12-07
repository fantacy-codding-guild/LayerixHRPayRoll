"use client";
import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "../lib/client";
import { AuthShell, Btn, Input, Msg } from "./ui";

// mode "activate": employee added by HR sets first password. mode "reset": forgot password.
export default function OtpFlow({ mode }: { mode: "activate" | "reset" }) {
  const r = useRouter();
  const [step, setStep] = useState(1);
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function send(e?: FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setErr("");
    setInfo("");
    try {
      await api("/api/auth/otp", "POST", { email });
      setStep(2);
      setWait(60);
      setInfo("If this email is registered, a 6-digit code has been sent.");
    } catch (x) {
      setErr((x as Error).message);
    }
    setBusy(false);
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    if (pw !== pw2) return setErr("Passwords do not match");
    setBusy(true);
    setErr("");
    try {
      const j = await api<{ role: string }>("/api/auth/reset", "POST", {
        email,
        otp,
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
    <AuthShell
      title={mode === "activate" ? "First time login" : "Forgot password"}
    >
      <Msg err={err} ok={info} />
      {step === 1 ? (
        <form onSubmit={send} className="space-y-3">
          <p className="text-sm text-gray-600">
            {mode === "activate"
              ? "Enter the email your HR added. We'll send a one-time code so you can set your password."
              : "Enter your email and we'll send a one-time code."}
          </p>
          <Input
            label="Email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <Btn disabled={busy} className="w-full">
            {busy ? "Sending..." : "Send code"}
          </Btn>
        </form>
      ) : (
        <form onSubmit={verify} className="space-y-3">
          <Input
            label="6-digit code"
            inputMode="numeric"
            maxLength={6}
            required
            value={otp}
            onChange={(e) => setOtp(e.target.value)}
          />
          <Input
            label="New password"
            type="password"
            required
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            hint="Min 8 characters, with a letter and a number"
          />
          <Input
            label="Confirm password"
            type="password"
            required
            value={pw2}
            onChange={(e) => setPw2(e.target.value)}
          />
          <Btn disabled={busy} className="w-full">
            {busy ? "Saving..." : "Set password & log in"}
          </Btn>
          <Btn
            type="button"
            variant="sec"
            className="w-full"
            disabled={wait > 0 || busy}
            onClick={() => send()}
          >
            {wait > 0 ? `Resend code in ${wait}s` : "Resend code"}
          </Btn>
        </form>
      )}
      <p className="mt-4 text-center text-sm">
        <Link href="/login" className="text-indigo-600">
          Back to login
        </Link>
      </p>
    </AuthShell>
  );
}
