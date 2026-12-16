import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { db } from "./db";
import { User } from "./models";
import { HttpError } from "./api";

const key = () => new TextEncoder().encode(process.env.JWT_SECRET);
const COOKIE = "sid";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type SessionUser = { _id: any; cid: any; role: "hr" | "md" | "emp"; name: string; email: string; dept?: string; branch?: string; mscope?: string; fin?: boolean; seeSal?: boolean; mgr?: any; tv?: number };

// The session check used to hit the database on every request. A 20-second cache removes most of that load
// (the free MongoDB tier is capped at about 100 operations/second). Password change or exit takes effect within 20 s.
const cache = new Map<string, { u: SessionUser | null; exp: number }>();
export const dropSession = (uid: string) => { for (const [k, v] of cache) if (v.u && String(v.u._id) === uid) cache.delete(k); };

export async function setSession(uid: string, tv = 0) {
  const t = await new SignJWT({ tv }).setProtectedHeader({ alg: "HS256" }).setSubject(uid).setExpirationTime("7d").sign(key());
  (await cookies()).set(COOKIE, t, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" && process.env.COOKIE_INSECURE !== "1", path: "/", maxAge: 7 * 86400,
  });
}

export async function clearSession() {
  (await cookies()).delete(COOKIE);
}

export async function getUser(): Promise<SessionUser | null> {
  const t = (await cookies()).get(COOKIE)?.value;
  if (!t) return null;
  const hit = cache.get(t);
  if (hit && hit.exp > Date.now()) return hit.u;
  try {
    const { payload } = await jwtVerify(t, key());
    await db();
    const u = await User.findById(payload.sub).select("cid role name email active exited tv dept branch mscope fin seeSal mgr").lean();
    const ok = u && u.active && !u.exited && (u.tv ?? 0) === ((payload.tv as number) ?? 0);
    const out = ok ? (u as SessionUser) : null;
    if (cache.size > 5000) cache.clear();
    cache.set(t, { u: out, exp: Date.now() + 20_000 });
    return out;
  } catch {
    return null;
  }
}

export async function requireUser(role?: "hr" | "md" | "emp") {
  const u = await getUser();
  if (!u) throw new HttpError(401, "Please log in");
  if (role && u.role !== role) throw new HttpError(403, "Not allowed");
  return u;
}

// HR administrators and MD/owner accounts (read access to dashboards and reports)
export async function requireStaff() {
  const u = await requireUser();
  if (u.role !== "hr" && u.role !== "md") throw new HttpError(403, "Not allowed");
  return u;
}

// HR admins, or employees flagged for finance access
export async function requireFinance() {
  const u = await requireUser();
  if (u.role !== "hr" && !u.fin) throw new HttpError(403, "Not allowed");
  return u;
}
