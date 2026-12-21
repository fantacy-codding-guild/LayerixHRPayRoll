import { db } from "@/lib/db";
import { User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { changePwZ } from "@/lib/validate";
import { dropSession, requireUser, setSession } from "@/lib/auth";
import { limited } from "@/lib/ratelimit";
import { hashPw, verifyPw } from "@/lib/password";
import { audit } from "@/lib/audit";

// Change your own password. Other devices are signed out; this one stays signed in.
export const POST = handler(async (req: Request) => {
  const me = await requireUser();
  if (await limited(`pw-change:${me._id}`, 10, 15 * 60_000)) throw new HttpError(429, "Too many attempts. Wait 15 minutes and try again.");
  const { current, password } = await body(req, changePwZ);
  await db();
  const u = await User.findById(me._id);
  if (!u) throw new HttpError(404, "Account not found");
  if (!(await verifyPw(current, u.pw)).ok) throw new HttpError(400, "Your current password is wrong");
  if (current === password) throw new HttpError(400, "Choose a password different from the current one");
  u.pw = await hashPw(password);
  u.tv = (u.tv ?? 0) + 1;
  await u.save();
  dropSession(String(u._id));
  await setSession(String(u._id), u.tv, { mfa: me.mfaOk }); // keeps the two-step status of the session it replaces
  await audit(u, "password", "account", u._id, "Changed own password");
  return ok();
});
