import { Company, User } from "./models";
import { HttpError } from "./api";
import { hashPw, verifyPw } from "./password";

// One answer for every failure (unknown email, wrong password, not activated, left, locked), so the login form
// can't be used to find out who has an account. Unknown accounts still run a password hash, so timing doesn't tell either.
export const LOGIN_FAILED = "Wrong email or password, or the account isn't activated yet (use First time login). After 5 wrong tries, sign-in pauses for 15 minutes.";
let dummy: Promise<string> | undefined;
const dummyHash = () => (dummy ??= hashPw("layerix-timing-equaliser"));

/** Email + password -> the user document, with the lockout after 5 misses. Shared by the web and the mobile sign-in. */
export async function passwordCheck(email: string, password: string) {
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
  // the password was right, so saying why is safe: the company was suspended by the platform (Phase 7.8)
  if (await Company.exists({ _id: u.cid, "suspended.at": { $exists: true } })) throw new HttpError(403, "This company's account is suspended. Contact support.");
  if (u.fails || v.rehash) { u.fails = 0; if (v.rehash) u.pw = await hashPw(password); await u.save(); }
  return u;
}
