import { timingSafeEqual } from "crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { emailZ, pwZ } from "@/lib/validate";
import { hmac } from "@/lib/crypto";
import { dropSession, setSession } from "@/lib/auth";
import { hashPw } from "@/lib/password";
import { ipOf, limited } from "@/lib/ratelimit";

export const POST = handler(async (req: Request) => {
  const { email, otp, password } = await body(
    req,
    z.object({ email: emailZ, otp: z.string().regex(/^\d{6}$/, "Enter the 6-digit code"), password: pwZ })
  );
  if (await limited(`reset-ip:${ipOf(req)}`, 30, 10 * 60_000)) throw new HttpError(429, "Too many attempts from this network. Try again in a few minutes.");
  // across every code sent to this address: at most 10 guesses an hour, so a 6-digit code can't be worked through
  if (await limited(`reset:${email}`, 10, 3600_000)) throw new HttpError(429, "Too many attempts. Request a new code in an hour.");
  await db();
  // claim one of the code's 5 tries atomically BEFORE comparing: parallel guesses can't all see "0 tries used"
  const u = await User.findOneAndUpdate(
    { email, exited: { $ne: true }, otp: { $exists: true, $ne: null }, otpExp: { $gt: Date.now() }, $or: [{ otpTries: { $lt: 5 } }, { otpTries: { $exists: false } }] },
    { $inc: { otpTries: 1 } },
    { returnDocument: "after" },
  );
  if (!u) throw new HttpError(400, "Code expired or invalid. Request a new one.");
  const a = Buffer.from(hmac(email + otp));
  const b = Buffer.from(u.otp);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new HttpError(400, "Wrong code");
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
