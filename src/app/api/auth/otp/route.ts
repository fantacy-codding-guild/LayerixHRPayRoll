import { randomInt } from "crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { Company, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { emailZ } from "@/lib/validate";
import { hmac } from "@/lib/crypto";
import { sendOtp } from "@/lib/mail";
import { ipOf, limited } from "@/lib/ratelimit";

// Used for BOTH first-time activation (employee added by HR) and forgot password.
// Always answers ok so it can't be used to discover which emails exist.
export const POST = handler(async (req: Request) => {
  const { email } = await body(req, z.object({ email: emailZ }));
  if (limited(`otp:${ipOf(req)}`, 15, 600_000)) throw new HttpError(429, "Too many code requests. Try again in a few minutes.");
  await db();
  const u = await User.findOne({ email });
  if (u && !u.exited && (!u.otpAt || Date.now() - u.otpAt > 60000)) {
    const otp = String(randomInt(100000, 1000000));
    u.otp = hmac(email + otp);
    u.otpExp = Date.now() + 10 * 60000;
    u.otpTries = 0;
    u.otpAt = Date.now();
    await u.save();
    const c = await Company.findById(u.cid).select("name");
    try {
      await sendOtp(email, otp, c?.name ?? "Payroll", !u.active);
    } catch (e) {
      console.error("Resend error:", e);
      throw new HttpError(502, "Could not send email. Please try again.");
    }
  }
  return ok();
});
