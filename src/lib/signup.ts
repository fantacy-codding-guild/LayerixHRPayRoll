/**
 * Open signup (Phase 7). Two steps, so an account only exists once its email is proven:
 *   1. POST /api/auth/signup         company + HR details + CAPTCHA -> a 6-digit code is emailed; nothing is created yet
 *   2. POST /api/auth/signup/verify  email + code -> the company and its first HR admin are created and signed in
 * Who may sign up:
 *   - the very first company on a fresh install (bootstrap), always;
 *   - anyone else only when SIGNUP_OPEN=true (ALLOW_MORE_COMPANIES=true still works), and in production only with a
 *     CAPTCHA configured (TURNSTILE_SECRET_KEY), so bots can't fill the database.
 * The answer to step 1 is the same whether or not the email already has an account (no account discovery).
 */
import { randomBytes } from "crypto";
import { cookies } from "next/headers";
import { HttpError } from "./api";
import { hmac } from "./crypto";
import { Company } from "./models";

export async function signupGate(): Promise<{ open: boolean; bootstrap: boolean; why?: string; captcha: boolean }> {
  const bootstrap = (await Company.estimatedDocumentCount()) === 0;
  const captcha = !!process.env.TURNSTILE_SECRET_KEY;
  if (bootstrap) return { open: true, bootstrap, captcha };
  const open = process.env.SIGNUP_OPEN === "true" || process.env.ALLOW_MORE_COMPANIES === "true";
  if (!open) return { open: false, bootstrap, captcha, why: "Signup is closed. Ask your HR admin for an account." };
  if (process.env.NODE_ENV === "production" && !captcha) return { open: false, bootstrap, captcha, why: "Signup is not available right now." }; // never open to bots
  return { open: true, bootstrap, captcha };
}

// throwaway inboxes: an account must belong to a mailbox someone keeps
const DISPOSABLE = new Set([
  "mailinator.com", "guerrillamail.com", "guerrillamail.info", "sharklasers.com", "10minutemail.com", "10minutemail.net", "tempmail.com", "temp-mail.org",
  "yopmail.com", "yopmail.fr", "trashmail.com", "getnada.com", "nada.email", "dispostable.com", "maildrop.cc", "throwawaymail.com", "fakeinbox.com",
  "mintemail.com", "mohmal.com", "emailondeck.com", "tempinbox.com", "spamgourmet.com", "mailnesia.com", "burnermail.io", "tempmailo.com", "moakt.com",
]);
export const isDisposable = (email: string) => {
  const d = email.split("@")[1]?.toLowerCase() ?? "";
  return [...DISPOSABLE].some((x) => d === x || d.endsWith(`.${x}`));
};

/** Cloudflare Turnstile. Without TURNSTILE_SECRET_KEY (development) it is skipped; signupGate keeps production closed then. */
export async function verifyCaptcha(token: string | undefined, ip: string) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return;
  if (!token) throw new HttpError(400, "Please complete the check that you're not a robot");
  const body = new URLSearchParams({ secret, response: token, ...(ip && ip !== "local" ? { remoteip: ip } : {}) });
  let ok = false;
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body, signal: AbortSignal.timeout(8000) });
    ok = !!((await r.json()) as { success?: boolean }).success;
  } catch { ok = false; }
  if (!ok) throw new HttpError(400, "The robot check failed. Please try again.");
}

/**
 * Binds a pending signup to the browser that entered its details. Without it, anyone could re-submit step 1 for
 * someone else's email with their own password, and the owner, typing the code they were emailed, would create an
 * account the other person knows the password to. The nonce lives in an HttpOnly cookie; only its hash is stored.
 */
const NONCE_COOKIE = "su";
export async function newSignupNonce() {
  const n = randomBytes(24).toString("base64url");
  (await cookies()).set(NONCE_COOKIE, n, {
    httpOnly: true, sameSite: "strict", path: "/api/auth/signup", maxAge: 15 * 60,
    secure: process.env.NODE_ENV === "production" && process.env.COOKIE_INSECURE !== "1",
  });
  return hmac(`signup-nonce:${n}`);
}
export async function signupNonceHash() {
  const n = (await cookies()).get(NONCE_COOKIE)?.value;
  return n && /^[A-Za-z0-9_-]{32}$/.test(n) ? hmac(`signup-nonce:${n}`) : null;
}
export async function dropSignupNonce() {
  (await cookies()).delete({ name: NONCE_COOKIE, path: "/api/auth/signup" });
}
