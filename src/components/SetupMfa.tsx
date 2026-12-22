"use client";
import { AuthShell, btnCls } from "./ui";
import { TwoStep } from "./SecurityForm";

/** Phase 9: required two-step login set-up, before anything else. */
export function SetupMfa({ home }: { home: string }) {
  async function out() {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.href = "/login";
  }
  return (
    <AuthShell title="Set up two-step login" subtitle="Your company requires it for HR, Finance, the owner and anyone with access to salaries, payments or settings. It takes two minutes with an authenticator app (Google Authenticator, Microsoft Authenticator, Authy).">
      <TwoStep />
      <div className="mt-6 flex flex-wrap gap-3 text-sm">
        <a href={home} className={btnCls("pri")}>Continue to the portal</a>
        <button type="button" onClick={out} className={btnCls("ghost")}>Sign out</button>
      </div>
      <p className="mt-3 text-xs text-slate-500">After you turn it on, this session counts as signed in with a code, so you can go straight on.</p>
    </AuthShell>
  );
}
