import { randomBytes, scrypt, timingSafeEqual } from "crypto";
import bcrypt from "bcryptjs";

// scrypt runs on libuv worker threads, so a burst of logins no longer freezes the whole server (bcryptjs did).
// Old bcrypt hashes still work and are upgraded to scrypt on the next successful login.
const sc = (pw: string, salt: Buffer) =>
  new Promise<Buffer>((res, rej) => scrypt(pw, salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? rej(e) : res(k))));

export async function hashPw(pw: string) {
  const salt = randomBytes(16);
  return `s1$${salt.toString("base64")}$${(await sc(pw, salt)).toString("base64")}`;
}

export async function verifyPw(pw: string, h?: string | null): Promise<{ ok: boolean; rehash: boolean }> {
  if (!h) return { ok: false, rehash: false };
  if (h.startsWith("s1$")) {
    const [, s, k] = h.split("$");
    const d = await sc(pw, Buffer.from(s, "base64"));
    const e = Buffer.from(k, "base64");
    return { ok: d.length === e.length && timingSafeEqual(d, e), rehash: false };
  }
  const ok = await bcrypt.compare(pw, h);
  return { ok, rehash: ok };
}
