import bcrypt from "bcryptjs";
import { timingSafeEqual } from "crypto";
import { z } from "zod";
import { db } from "../../../../lib/db";
import { User } from "../../../../lib/models";
import { handler, body, ok, HttpError } from "../../../../lib/api";
import { emailZ, pwZ } from "../../../../lib/validate";
import { hmac } from "../../../../lib/crypto";
import { setSession } from "../../../../lib/auth";

export const POST = handler(async (req: Request) => {
  const { email, otp, password } = await body(
    req,
    z.object({
      email: emailZ,
      otp: z.string().regex(/^\d{6}$/, "Enter the 6-digit code"),
      password: pwZ,
    }),
  );
  await db();
  const u = await User.findOne({ email });
  if (
    !u ||
    u.exited ||
    !u.otp ||
    !u.otpExp ||
    u.otpExp < Date.now() ||
    (u.otpTries || 0) >= 5
  )
    throw new HttpError(400, "Code expired or invalid. Request a new one.");
  const a = Buffer.from(hmac(email + otp));
  const b = Buffer.from(u.otp);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    u.otpTries = (u.otpTries || 0) + 1;
    await u.save();
    throw new HttpError(400, "Wrong code");
  }
  u.pw = await bcrypt.hash(password, 10);
  u.active = true;
  u.otp = undefined;
  u.otpExp = undefined;
  u.otpTries = 0;
  u.fails = 0;
  u.lockTo = undefined;
  await u.save();
  await setSession(String(u._id));
  return ok({ role: u.role });
});
