import { z } from "zod";
import { db } from "@/lib/db";
import { User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { emailZ } from "@/lib/validate";
import { setSession } from "@/lib/auth";
import { hashPw, verifyPw } from "@/lib/password";
import { ipOf, limited } from "@/lib/ratelimit";

export const POST = handler(async (req: Request) => {
  const { email, password } = await body(req, z.object({ email: emailZ, password: z.string().min(1).max(100) }));
  if (limited(`login:${ipOf(req)}`, 30, 60_000)) throw new HttpError(429, "Too many attempts from this network. Wait a minute and try again.");
  await db();
  const u = await User.findOne({ email });
  if (u?.lockTo && u.lockTo > Date.now()) throw new HttpError(429, "Too many attempts. Try again in 15 minutes.");
  if (u && !u.active && !u.exited)
    throw new HttpError(403, "Account not activated yet. Use 'First time login' to set your password.");
  const v = u && !u.exited ? await verifyPw(password, u.pw) : { ok: false, rehash: false };
  const good = v.ok;
  if (!u || !good) {
    if (u) {
      u.fails = (u.fails || 0) + 1;
      if (u.fails >= 5) { u.lockTo = Date.now() + 15 * 60000; u.fails = 0; }
      await u.save();
    }
    throw new HttpError(401, "Invalid email or password");
  }
  if (u.fails || v.rehash) { u.fails = 0; if (v.rehash) u.pw = await hashPw(password); await u.save(); }
  await setSession(String(u._id), u.tv ?? 0);
  return ok({ role: u.role });
});
