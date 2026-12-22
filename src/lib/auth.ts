import { SignJWT, jwtVerify } from "jose";
import { cookies, headers } from "next/headers";
import { db } from "./db";
import { ensureKey } from "./keys";
import { Company, User } from "./models";
import { deviceLive } from "./devices";
import { HttpError } from "./api";
import { holdsSensitive } from "./permissions";

const key = () => new TextEncoder().encode(process.env.JWT_SECRET);
const COOKIE = "sid";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type SessionUser = { _id: any; cid: any; role: "hr" | "md" | "emp" | "fin"; name: string; email: string; dept?: string; branch?: string; mscope?: string; bscope?: string[]; fin?: boolean; seeSal?: boolean; mgr?: any; tv?: number; branchId?: any; deptId?: any; teamId?: any; mfaOk?: boolean; did?: string; mfaNeeded?: boolean };

// The session check used to hit the database on every request. A 20-second cache removes most of that load
// (the free MongoDB tier is capped at about 100 operations/second). Password change or exit takes effect within 20 s.
const cache = new Map<string, { u: SessionUser | null; exp: number }>();
export const dropSession = (uid: string) => { for (const [k, v] of cache) if (v.u && String(v.u._id) === uid) cache.delete(k); };
/** A company-wide rule changed (e.g. two-step login made required): forget its cached sessions on this server now.
 *  Other servers pick it up when their entry expires (20 s at most). */
export const dropCompanySessions = (cid: unknown) => { for (const [k, v] of cache) if (v.u && String(v.u.cid) === String(cid)) cache.delete(k); };

/** Signs a session token. Browsers get it as an httpOnly cookie; the mobile app (header x-client: mobile) also receives it in the response body. */
/** `mfa: true` marks a session that was opened with a two-step code: only those can release payments. */
export async function issueToken(uid: string, tv = 0, days = 7, mfa = false) {
  return new SignJWT(mfa ? { tv, mfa: true } : { tv }).setProtectedHeader({ alg: "HS256" }).setSubject(uid).setExpirationTime(`${days}d`).sign(key());
}

export async function setSession(uid: string, tv = 0, o: { mobile?: boolean; mfa?: boolean } = {}) {
  const token = await issueToken(uid, tv, o.mobile ? 30 : 7, !!o.mfa);
  if (!o.mobile) {
    (await cookies()).set(COOKIE, token, {
      httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" && process.env.COOKIE_INSECURE !== "1", path: "/", maxAge: 7 * 86400,
    });
  }
  return token;
}

export const isMobile = async () => ((await headers()).get("x-client") || "").toLowerCase() === "mobile";

export async function clearSession() {
  (await cookies()).delete(COOKIE);
}

export async function getUser(): Promise<SessionUser | null> {
  const bearer = ((await headers()).get("authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1];
  const t = bearer || (await cookies()).get(COOKIE)?.value;
  if (!t) return null;
  const hit = cache.get(t);
  if (hit && hit.exp > Date.now()) return hit.u;
  try {
    const { payload } = await jwtVerify(t, key());
    await db();
    const u = await User.findById(payload.sub).select("cid role name email active exited tv dept branch mscope bscope fin seeSal mgr branchId deptId teamId").lean();
    if (payload.p) return null; // a two-step ticket is never a session
    const co = u ? await Company.findById(u.cid).select("mfaRequired").lean<{ mfaRequired?: boolean }>() : null;
    const ok = u && u.active && !u.exited && (u.tv ?? 0) === ((payload.tv as number) ?? 0);
    // a phone's access token (Phase 8.1) dies with its device: revocation reaches every server within the 5 s cache
    const live = !payload.did || (await deviceLive(String(payload.did)));
    // Phase 9: where the company requires it, staff without a two-step session may only set two-step login up.
    // Staff = the role field, or anyone granted a sensitive permission (salaries, payments, settings...) by a role.
    let mfaNeeded = false;
    if (ok && co?.mfaRequired && payload.mfa !== true) {
      mfaNeeded = u.role === "hr" || u.role === "fin" || u.role === "md" || !!u.fin;
      if (!mfaNeeded) {
        const { loadActor } = await import("./org"); // org imports this file; loaded here to avoid an import cycle
        mfaNeeded = holdsSensitive(await loadActor(u as unknown as SessionUser));
      }
    }
    const out = ok && live ? ({ ...u, mfaOk: payload.mfa === true, did: payload.did ? String(payload.did) : undefined, mfaNeeded } as SessionUser) : null;
    if (out) await ensureKey(out.cid); // the company's data key (Phase 7.4), loaded before any route writes a secret
    if (cache.size > 5000) cache.clear();
    cache.set(t, { u: out, exp: Date.now() + (payload.did ? 5_000 : 20_000) });
    return out;
  } catch {
    return null;
  }
}

export const MFA_REQUIRED_MSG = "Your company requires two-step login for HR, Finance, the owner and anyone with access to salaries, payments or settings. Set it up under Security, then sign in again with your code.";

/** `enroll`: the few routes that must work before two-step login is set up (its own setup, who am I). */
export async function requireUser(role?: "hr" | "md" | "emp", o: { enroll?: boolean } = {}) {
  const u = await getUser();
  if (!u) throw new HttpError(401, "Please log in");
  if (u.mfaNeeded && !o.enroll) throw new HttpError(403, MFA_REQUIRED_MSG);
  if (role && u.role !== role) throw new HttpError(403, "Not allowed");
  return u;
}

// --- access levels -------------------------------------------------------------------------------------------------
// hr  with empty bscope = company-wide HR admin     hr with bscope = branch HR (only those branches)
// fin = finance staff (branch-limited if bscope set)  md = owner dashboard  emp = employee (may carry the fin flag)
export const scopeOf = (u: SessionUser): string[] | null => (u.bscope && u.bscope.length ? u.bscope : null);
export const inScope = (u: SessionUser, branch?: string | null) => { const s = scopeOf(u); return !s || (!!branch && s.includes(branch)); };
/** Mongo filter limiting employees to the user's branches. */
export const branchFilter = (u: SessionUser) => { const s = scopeOf(u); return s ? { branch: { $in: s } } : {}; };

/** Any HR (company-wide or branch). Use scope helpers to limit data. */
export async function requireHr() {
  const u = await requireUser();
  if (u.role !== "hr") throw new HttpError(403, "Not allowed");
  return u;
}

/** Company-wide HR admin only: settings, company, accounts, audit, backup, locks. */
export async function requireHrAdmin() {
  const u = await requireHr();
  if (scopeOf(u)) throw new HttpError(403, "This is limited to company-wide HR administrators");
  return u;
}

// HR, MD and finance staff (read access to reports and payouts)
export async function requireStaff() {
  const u = await requireUser();
  if (u.role !== "hr" && u.role !== "md" && u.role !== "fin") throw new HttpError(403, "Not allowed");
  return u;
}

// HR, finance staff, or employees flagged for finance access
export async function requireFinance() {
  const u = await requireUser();
  if (u.role !== "hr" && u.role !== "fin" && !u.fin) throw new HttpError(403, "Not allowed");
  return u;
}

// --- two-step login ------------------------------------------------------------------------------------------------
// After a correct password, an account with two-step login gets a 5-minute ticket (not a session) to exchange for a code.
// Tickets are signed with a key derived from JWT_SECRET, so a ticket can never pass as a session token.
const ticketKey = () => new TextEncoder().encode(`${process.env.JWT_SECRET}:mfa-ticket`);

export const mfaTicket = (uid: string, tv: number) =>
  new SignJWT({ tv, p: "mfa" }).setProtectedHeader({ alg: "HS256" }).setSubject(uid).setExpirationTime("5m").sign(ticketKey());

export async function readMfaTicket(t: string) {
  try {
    const { payload } = await jwtVerify(t, ticketKey());
    return payload.p === "mfa" && payload.sub ? { uid: payload.sub, tv: (payload.tv as number) ?? 0 } : null;
  } catch {
    return null;
  }
}

/** Releasing money needs a session opened with a two-step code. */
export function requireMfa(u: SessionUser) {
  if (!u.mfaOk) throw new HttpError(403, "Releasing payments needs two-step login. Turn it on under Security, then sign out and sign in again with your code.");
}
