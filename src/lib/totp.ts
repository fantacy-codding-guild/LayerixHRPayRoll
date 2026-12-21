// Time-based one-time codes (RFC 6238: HMAC-SHA1, 6 digits, 30-second steps), the format Google Authenticator,
// Microsoft Authenticator, Authy and 1Password all use. Pure Node crypto, unit-tested against the RFC vectors.
import { createHmac, randomBytes, timingSafeEqual } from "crypto";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Uint8Array) {
  let bits = 0, val = 0, out = "";
  for (const b of buf) {
    val = (val << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string) {
  const clean = s.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0, val = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error("Invalid base32");
    val = (val << 5) | i; bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

/** A new 160-bit secret, base32 (what the user types into the authenticator app). */
export const newSecret = () => base32Encode(randomBytes(20));

export const stepAt = (ms = Date.now()) => Math.floor(ms / 1000 / 30);

/** The code for one time-step. `digits` is 6 for real use; the RFC test vectors use 8. */
export function codeAt(secret: string, step: number, digits = 6) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", base32Decode(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 10 ** digits).padStart(digits, "0");
}

/**
 * Checks a code against the current step and one step either side (clock drift).
 * Returns the matched step, or null. Steps at or before `after` are refused, so a code can't be used twice.
 */
export function verifyCode(secret: string, code: string, after = -1, now = Date.now()): number | null {
  const c = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(c)) return null;
  const cur = stepAt(now);
  for (const s of [cur - 1, cur, cur + 1]) {
    if (s <= after) continue;
    const want = Buffer.from(codeAt(secret, s));
    if (timingSafeEqual(want, Buffer.from(c))) return s;
  }
  return null;
}

/** otpauth:// link: tapping it on a phone opens the authenticator app with the key filled in. */
export const otpauthUri = (secret: string, account: string, issuer = "Layerix Payroll") =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;

/** 10 one-time recovery codes like "7K4P-2QXM" (shown once; only their hashes are stored). */
export const newRecoveryCodes = () =>
  Array.from({ length: 10 }, () => { const s = base32Encode(randomBytes(5)).slice(0, 8); return `${s.slice(0, 4)}-${s.slice(4)}`; });

export const normRecovery = (s: string) => s.toUpperCase().replace(/[^A-Z2-7]/g, "");
