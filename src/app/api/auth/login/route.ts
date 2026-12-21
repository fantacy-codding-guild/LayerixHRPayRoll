import { z } from "zod";
import { db } from "@/lib/db";
import { User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { emailZ } from "@/lib/validate";
import { mfaTicket, setSession } from "@/lib/auth";
import { hashPw, verifyPw } from "@/lib/password";
import { ipOf, limited } from "@/lib/ratelimit";

// One answer for every failure (unknown email, wrong password, not activated, left, locked), so the login form
// can't be used to find out who has an account. Unknown accounts still run a password hash, so timing doesn't tell either.
const LOGIN_FAILED = "Wrong email or password, or the account isn't activated yet (use First time login). After 5 wrong tries, sign-in pauses for 15 minutes.";
let dummy: Promise<string> | undefined;
const dummyHash = () => (dummy ??= hashPw("layerix-timing-equaliser"));

export const POST = handler(async (req: Request) => {
  const { email, password } = await body(req, z.object({ email: emailZ, password: z.string().min(1).max(100) }));
  if (limited(`login:${ipOf(req)}`, 30, 60_000)) throw new HttpError(429, "Too many attempts from this network. Wait a minute and try again.");
  await db();
  const u = await User.findOne({ email });
  const usable = !!u && u.active && !u.exited && !(u.lockTo && u.lockTo > Date.now());
  const v = await verifyPw(password, usable ? u.pw : await dummyHash());
  if (!usable || !v.ok) {
    if (usable) {
      u.fails = (u.fails || 0) + 1;
      if (u.fails >= 5) { u.lockTo = Date.now() + 15 * 60000; u.fails = 0; }
      await u.save();
    }
    throw new HttpError(401, LOGIN_FAILED);
  }
  if (u.fails || v.rehash) { u.fails = 0; if (v.rehash) u.pw = await hashPw(password); await u.save(); }
  // two-step login: the password alone opens nothing; the code is checked by POST /api/auth/mfa
  if (u.mfa?.on) return ok({ mfa: true, ticket: await mfaTicket(String(u._id), u.tv ?? 0) });
  await setSession(String(u._id), u.tv ?? 0);
  return ok({ role: u.role });
});
