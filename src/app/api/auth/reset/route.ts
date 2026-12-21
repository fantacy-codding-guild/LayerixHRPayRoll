import { timingSafeEqual } from "crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { emailZ, pwZ } from "@/lib/validate";
import { hmac } from "@/lib/crypto";
import { dropSession, setSession } from "@/lib/auth";
import { hashPw } from "@/lib/password";

export const POST = handler(async (req: Request) => {
  const { email, otp, password } = await body(
    req,
    z.object({ email: emailZ, otp: z.string().regex(/^\d{6}$/, "Enter the 6-digit code"), password: pwZ })
  );
  await db();
  const u = await User.findOne({ email });
  if (!u || u.exited || !u.otp || !u.otpExp || u.otpExp < Date.now() || (u.otpTries || 0) >= 5)
    throw new HttpError(400, "Code expired or invalid. Request a new one.");
  const a = Buffer.from(hmac(email + otp));
  const b = Buffer.from(u.otp);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    u.otpTries = (u.otpTries || 0) + 1;
    await u.save();
    throw new HttpError(400, "Wrong code");
  }
  u.pw = await hashPw(password);
  u.tv = (u.tv ?? 0) + 1; // signs out every other device
  u.active = true;
  u.otp = undefined; u.otpExp = undefined; u.otpTries = 0; u.fails = 0; u.lockTo = undefined;
  await u.save();
  dropSession(String(u._id));
  // an email code proves the inbox, not the phone: with two-step login on, sign in again (password + app code)
  if (u.mfa?.on) return ok({ role: u.role, signIn: true });
  await setSession(String(u._id), u.tv);
  return ok({ role: u.role });
});
