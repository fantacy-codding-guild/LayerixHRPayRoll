import bcrypt from "bcryptjs";
import { z } from "zod";
import { db } from "../../../../lib/db";
import { User } from "../../../../lib/models";
import { handler, body, ok, HttpError } from "../../../../lib/api";
import { emailZ } from "../../../../lib/validate";
import { setSession } from "../../../../lib/auth";

export const POST = handler(async (req: Request) => {
  const { email, password } = await body(
    req,
    z.object({ email: emailZ, password: z.string().min(1).max(100) }),
  );
  await db();
  const u = await User.findOne({ email });
  if (u?.lockTo && u.lockTo > Date.now())
    throw new HttpError(429, "Too many attempts. Try again in 15 minutes.");
  if (u && !u.active && !u.exited)
    throw new HttpError(
      403,
      "Account not activated yet. Use 'First time login' to set your password.",
    );
  const good = !!u?.pw && !u.exited && (await bcrypt.compare(password, u.pw));
  if (!u || !good) {
    if (u) {
      u.fails = (u.fails || 0) + 1;
      if (u.fails >= 5) {
        u.lockTo = Date.now() + 15 * 60000;
        u.fails = 0;
      }
      await u.save();
    }
    throw new HttpError(401, "Invalid email or password");
  }
  if (u.fails) {
    u.fails = 0;
    await u.save();
  }
  await setSession(String(u._id));
  return ok({ role: u.role });
});
