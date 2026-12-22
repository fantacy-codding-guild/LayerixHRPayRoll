/**
 * First-time setup. This is a single-company install for Layerix: the setup form works only while the database has
 * no company yet, and creates the company and its first HR admin. After that it is closed for good; HR adds every
 * other account from inside the app. Two steps, so the admin's email is proven before anything is created:
 *   1. POST /api/auth/signup         company + HR details -> a 6-digit code is emailed; nothing is created yet
 *   2. POST /api/auth/signup/verify  email + code -> the company and its first HR admin are created and signed in
 */
import { randomBytes } from "crypto";
import { cookies } from "next/headers";
import { hmac } from "./crypto";
import { Company } from "./models";

export async function signupGate(): Promise<{ open: boolean; why?: string }> {
  if ((await Company.estimatedDocumentCount()) === 0) return { open: true };
  return { open: false, why: "Layerix is already set up. Ask your HR admin for an account." };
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
