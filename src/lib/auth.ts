import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { db } from "./db";
import { User, SAFE } from "./models";
import { HttpError } from "./api";

const key = () => new TextEncoder().encode(process.env.JWT_SECRET);
const COOKIE = "sid";

export async function setSession(uid: string) {
  const t = await new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(uid)
    .setExpirationTime("7d")
    .sign(key());
  (await cookies()).set(COOKIE, t, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 7 * 86400,
  });
}

export async function clearSession() {
  (await cookies()).delete(COOKIE);
}

export async function getUser() {
  const t = (await cookies()).get(COOKIE)?.value;
  if (!t) return null;
  try {
    const { payload } = await jwtVerify(t, key());
    await db();
    const u = await User.findById(payload.sub).select(SAFE);
    return u && u.active && !u.exited ? u : null;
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

// HR administrators and MD/owner accounts (dashboard read access)
export async function requireStaff() {
  const u = await requireUser();
  if (u.role !== "hr" && u.role !== "md") throw new HttpError(403, "Not allowed");
  return u;
}
