import { Company, User } from "./models";
import { HttpError } from "./api";
import { hmac } from "./crypto";
import { ensureKey } from "./keys";
import { dropSession, readMfaTicket, setSession, type SessionUser } from "./auth";
import { verifyPw } from "./password";
import { limited } from "./ratelimit";
import { audit } from "./audit";
import { newRecoveryCodes, newSecret, normRecovery, otpauthUri, verifyCode } from "./totp";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

const rcHash = (code: string) => hmac(`mfa-rc:${normRecovery(code)}`);
/** Who must use two-step login to release money: HR, finance staff and employees with finance access. */
export const mfaExpected = (u: { role?: string; fin?: boolean }) => u.role === "hr" || u.role === "fin" || !!u.fin;

async function me(u: SessionUser) {
  const x = await User.findById(u._id);
  if (!x) throw new HttpError(404, "Account not found");
  return x;
}

export async function mfaStatus(u: SessionUser) {
  const x: A = await User.findById(u._id).select("role fin mfa.on mfa.at mfa.rc").lean();
  return { on: !!x?.mfa?.on, since: x?.mfa?.at ?? null, recoveryLeft: x?.mfa?.rc?.length ?? 0, expected: mfaExpected(x ?? {}), thisSession: !!u.mfaOk };
}

/** Step 1: a new key for the authenticator app (needs the password, so a stolen open session can't attach a phone). */
export async function mfaSetup(u: SessionUser, password: string) {
  const x: A = await me(u);
  if (x.mfa?.on) throw new HttpError(400, "Two-step login is already on");
  if (!(await verifyPw(password, x.pw)).ok) throw new HttpError(400, "Your password is wrong");
  const key = newSecret();
  x.set("mfa.pend", key);
  await x.save();
  return { key, uri: otpauthUri(key, x.email) };
}

/** Step 2: the first code from the app proves it is set up. Returns the recovery codes (shown once). */
export async function mfaEnable(u: SessionUser, code: string) {
  const x: A = await me(u);
  const pend = x.get("mfa.pend");
  if (x.mfa?.on) throw new HttpError(400, "Two-step login is already on");
  if (!pend) throw new HttpError(400, "Start the setup again");
  const step = verifyCode(pend, code);
  if (step === null) throw new HttpError(400, "That code didn't match. Check the phone's clock and try the newest code.");
  const codes = newRecoveryCodes();
  x.set("mfa", { on: true, key: pend, pend: undefined, step, rc: codes.map(rcHash), at: new Date() });
  await x.save();
  await setSession(String(x._id), x.tv ?? 0, { mfa: true }); // this session has just proved the code
  await audit(u, "mfa", "account", x._id, "Turned on two-step login");
  return { codes };
}

/** Checks an app code or a recovery code for this user and burns it. Locks like a wrong password after 5 misses. */
async function spendCode(x: A, code: string) {
  if (x.mfa?.lockTo && x.mfa.lockTo > Date.now()) throw new HttpError(429, "Too many wrong codes. Wait 15 minutes and try again.");
  // per account as well as per network: guesses spread across many IPs or fresh tickets still hit this
  if (await limited(`mfa-acct:${x._id}`, 10, 15 * 60_000)) throw new HttpError(429, "Too many attempts. Wait 15 minutes and try again.");
  const c = code.trim();
  let good = false, recovery = false;
  if (/^\d{6}$/.test(c.replace(/\s/g, ""))) {
    const step = verifyCode(x.get("mfa.key"), c, x.mfa.step ?? -1);
    // atomic: the same code (time-step) can't be used twice, even by two requests at once
    if (step !== null) good = (await User.updateOne({ _id: x._id, $or: [{ "mfa.step": { $lt: step } }, { "mfa.step": { $exists: false } }] }, { $set: { "mfa.step": step } })).modifiedCount === 1;
  } else if (normRecovery(c).length === 8) {
    const h = rcHash(c);
    good = (await User.updateOne({ _id: x._id, "mfa.rc": h }, { $pull: { "mfa.rc": h } })).modifiedCount === 1;
    recovery = good;
  }
  if (!good) {
    // atomic increment, so parallel guesses all count; 5 misses lock codes for 15 minutes
    const after: A = await User.findOneAndUpdate({ _id: x._id }, { $inc: { "mfa.fails": 1 } }, { new: true }).select("mfa.fails").lean();
    if ((after?.mfa?.fails ?? 0) >= 5) await User.updateOne({ _id: x._id }, { $set: { "mfa.fails": 0, "mfa.lockTo": Date.now() + 15 * 60000 } });
    throw new HttpError(401, "Wrong code");
  }
  if (x.mfa?.fails || x.mfa?.lockTo) await User.updateOne({ _id: x._id }, { $unset: { "mfa.fails": 1, "mfa.lockTo": 1 } });
  return { recovery };
}

/** Ticket from the password step + a code -> the user (code burnt). Shared by the web and the mobile sign-in. */
export async function mfaCheck(ticket: string, code: string) {
  const t = await readMfaTicket(ticket);
  if (!t) throw new HttpError(401, "Sign-in timed out. Enter your password again.");
  const x: A = await User.findById(t.uid);
  if (!x || !x.active || x.exited || (x.tv ?? 0) !== t.tv || !x.mfa?.on) throw new HttpError(401, "Sign-in timed out. Enter your password again.");
  if (await Company.exists({ _id: x.cid, "suspended.at": { $exists: true } })) throw new HttpError(403, "This company's account is suspended. Contact support.");
  await ensureKey(x.cid); // the code secret is sealed with the company key; there's no session yet to have loaded it
  const { recovery } = await spendCode(x, code);
  if (recovery) await audit({ _id: x._id, cid: x.cid, name: x.name } as SessionUser, "mfa", "account", x._id, "Signed in with a recovery code");
  return { x, recovery };
}

/** Sign-in, second half (browser): ticket from the password step + a code. */
export async function mfaSignIn(ticket: string, code: string) {
  const { x, recovery } = await mfaCheck(ticket, code);
  await setSession(String(x._id), x.tv ?? 0, { mfa: true });
  return { role: x.role, recoveryLeft: (x.mfa.rc?.length ?? 1) - (recovery ? 1 : 0) };
}

/** Turn off (own account): password + a current code. All other sessions are signed out. */
export async function mfaDisable(u: SessionUser, password: string, code: string) {
  const x: A = await me(u);
  if (!x.mfa?.on) throw new HttpError(400, "Two-step login is already off");
  if (!(await verifyPw(password, x.pw)).ok) throw new HttpError(400, "Your password is wrong");
  await spendCode(x, code);
  await User.updateOne({ _id: x._id }, { $set: { "mfa.on": false }, $unset: { "mfa.key": 1, "mfa.pend": 1, "mfa.rc": 1, "mfa.step": 1, "mfa.fails": 1, "mfa.lockTo": 1 }, $inc: { tv: 1 } });
  dropSession(String(x._id));
  await setSession(String(x._id), (x.tv ?? 0) + 1);
  await audit(u, "mfa", "account", x._id, "Turned off two-step login");
}

/** New recovery codes (old ones stop working). Needs a current code. */
export async function mfaNewRecovery(u: SessionUser, code: string) {
  const x: A = await me(u);
  if (!x.mfa?.on) throw new HttpError(400, "Turn on two-step login first");
  await spendCode(x, code);
  const codes = newRecoveryCodes();
  await User.updateOne({ _id: x._id }, { $set: { "mfa.rc": codes.map(rcHash) } });
  await audit(u, "mfa", "account", x._id, "Made new two-step recovery codes");
  return { codes };
}

/** Lost phone and recovery codes: a company-wide HR admin turns it off for someone else (never themselves). */
export async function mfaResetFor(by: SessionUser, uid: string, reason: string) {
  if (String(by._id) === uid) throw new HttpError(400, "Use Security to change your own two-step login");
  const x: A = await User.findOne({ _id: uid, cid: by.cid, deletedAt: { $exists: false } }).select("name email mfa.on");
  if (!x) throw new HttpError(404, "Not found");
  if (!x.mfa?.on) throw new HttpError(400, `${x.name} doesn't use two-step login`);
  await User.updateOne({ _id: x._id }, { $set: { "mfa.on": false }, $unset: { "mfa.key": 1, "mfa.pend": 1, "mfa.rc": 1, "mfa.step": 1, "mfa.fails": 1, "mfa.lockTo": 1 }, $inc: { tv: 1 } });
  dropSession(String(x._id));
  await audit(by, "mfa", "account", x._id, `Reset two-step login for ${x.name} (${x.email}). Reason: ${reason}`);
}
