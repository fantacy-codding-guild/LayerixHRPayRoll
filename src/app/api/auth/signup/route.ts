import { randomInt } from "crypto";
import { z } from "zod";
import { hashPw } from "@/lib/password";
import { db } from "@/lib/db";
import { Signup, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { signupZ } from "@/lib/validate";
import { hmac } from "@/lib/crypto";
import { layout, sendMail, sendOtp } from "@/lib/mail";
import { ipOf, limited } from "@/lib/ratelimit";
import { isDisposable, newSignupNonce, signupGate, verifyCaptcha } from "@/lib/signup";

// Is signup open here, and is a robot check needed? (the page asks before showing the form)
export const GET = handler(async () => {
  await db();
  const g = await signupGate();
  return ok({ open: g.open, why: g.why, captcha: g.captcha, siteKey: g.captcha ? process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? null : null });
});

// Step 1: check everything, email a code. Nothing is created until the code comes back (step 2: /verify).
export const POST = handler(async (req: Request) => {
  const ip = ipOf(req);
  if (await limited(`signup:${ip}`, 5, 3600_000)) throw new HttpError(429, "Too many sign-ups from this network. Try again later.");
  const d = await body(req, signupZ.extend({ captcha: z.string().max(4096).optional() }));
  await db();
  const g = await signupGate();
  if (!g.open) throw new HttpError(403, g.why ?? "Signup is closed.");
  await verifyCaptcha(d.captcha, ip);
  if (isDisposable(d.email)) throw new HttpError(400, "Please use your work email address, not a temporary inbox.");
  if (await limited(`signup-mail:${d.email}`, 4, 3600_000)) throw new HttpError(429, "Too many codes sent to this address. Try again in an hour.");

  const { hrName, email, password, captcha: _c, ...co } = d;
  void _c;
  if (await User.exists({ email })) {
    await newSignupNonce(); // the same cookie as a real signup gets, so the reply looks the same
    // same answer as a new address; the owner is told by email instead (no account discovery)
    void sendMail(email, "You already have a Layerix account", layout("You already have an account", "Someone tried to sign up with this email address. You already have an account: sign in, or use Forgot password on the sign-in page. If it wasn't you, you can ignore this email."));
    return ok({ verify: true });
  }
  const prev = await Signup.findOne({ email }).select("sentAt").lean<{ sentAt?: number }>();
  if (prev?.sentAt && Date.now() - prev.sentAt < 60_000) throw new HttpError(429, "A code was just sent. Wait a minute before asking for another.");
  // a fresh nonce only once we will store it: a throttled retry must not replace the cookie the pending signup expects
  const nh = await newSignupNonce();
  const otp = String(randomInt(100000, 1000000));
  await Signup.findOneAndUpdate({ email }, { $set: { co, hrName, pw: await hashPw(password), otp: hmac(`signup:${email}:${otp}`), nh, exp: Date.now() + 15 * 60_000, tries: 0, sentAt: Date.now(), ip, at: new Date() } }, { upsert: true });
  try { await sendOtp(email, otp, co.name, true); }
  catch { throw new HttpError(502, "Could not send the email. Check the address and try again."); }
  return ok({ verify: true });
});
