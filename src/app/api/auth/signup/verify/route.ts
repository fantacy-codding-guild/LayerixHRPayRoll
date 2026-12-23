import { timingSafeEqual } from "crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { Company, Signup, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { emailZ } from "@/lib/validate";
import { hmac } from "@/lib/crypto";
import { ensureKey } from "@/lib/keys";
import { setSession } from "@/lib/auth";
import { ipOf, limited } from "@/lib/ratelimit";
import { dropSignupNonce, signupGate, signupNonceHash } from "@/lib/signup";
import { audit } from "@/lib/audit";

// Step 2 of first-time setup: the emailed code proves the inbox; only now are the company and its first HR admin created.
export const POST = handler(async (req: Request) => {
  if (await limited(`signup-verify:${ipOf(req)}`, 30, 10 * 60_000)) throw new HttpError(429, "Too many attempts. Try again in a few minutes.");
  const { email, otp } = await body(req, z.object({ email: emailZ, otp: z.string().regex(/^\d{6}$/, "Enter the 6-digit code") }));
  if (await limited(`signup-verify:${email}`, 10, 3600_000)) throw new HttpError(429, "Too many attempts. Start again in an hour.");
  await db();
  const g = await signupGate();
  if (!g.open) throw new HttpError(403, g.why ?? "Signup is closed.");
  // only the browser that entered the details (its nonce cookie) can finish; someone who re-submitted step 1 for this
  // email from elsewhere replaced the pending signup with their nonce, so the owner's code can't complete theirs
  const nh = await signupNonceHash();
  if (!nh) throw new HttpError(400, "Start again from the signup form in this browser.");
  // claim one of the code's 5 tries before comparing, so parallel guesses can't share one try
  const s = await Signup.findOneAndUpdate({ email, nh, exp: { $gt: Date.now() }, tries: { $lt: 5 } }, { $inc: { tries: 1 } }, { returnDocument: "after" }).lean<{ _id: unknown; co: Record<string, unknown>; hrName: string; pw: string; otp: string }>();
  if (!s) throw new HttpError(400, "The code has expired, or the signup was started again elsewhere. Start again to get a new one.");
  const a = Buffer.from(hmac(`signup:${email}:${otp}`)), b = Buffer.from(s.otp);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new HttpError(400, "Wrong code");
  // one use: whoever deletes it creates the company (a double click can't make two)
  const del = await Signup.deleteOne({ _id: s._id });
  if (!del.deletedCount) throw new HttpError(409, "This signup was already completed. Sign in.");
  if (await User.exists({ email })) throw new HttpError(409, "This email already has an account. Sign in.");
  // single-company install: never a second company, even if two setups were started at once
  if (await Company.exists({})) throw new HttpError(409, "Layerix is already set up. Sign in.");
  const c = await Company.create({ ...s.co, orgV2: true, mail: { invite: true, published: true, approvals: true } });
  await ensureKey(c._id); // its own data key before anything encrypted is written
  const u = await User.create({ cid: c._id, email, role: "hr", name: s.hrName, active: true, pw: s.pw, tv: 0 });
  await audit({ _id: u._id, cid: c._id, name: s.hrName }, "signup", "company", c._id, `Company created by ${s.hrName} (${email}), email verified`);
  await dropSignupNonce();
  await setSession(String(u._id), 0);
  return ok({ role: "hr" });
});
