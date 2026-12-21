import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "crypto";

/**
 * AES-256-GCM for sensitive fields (PAN, bank account, two-step login secrets, storage passwords).
 *
 * Phase 7: envelope encryption. Each company has its own random key (Company.dek), stored wrapped (encrypted) with the
 * master DATA_KEY. Values are written as "v2:<company id>:<sealed>" with the company's key; older values (no prefix) are
 * sealed with DATA_KEY directly and still open. So:
 *   - deleting a company's key makes its data unreadable everywhere, backups included (crypto-shredding);
 *   - rotating DATA_KEY only re-wraps the company keys (scripts/migrate-keys.mjs), the data is untouched.
 * The keyring is filled from the database by lib/db.ts; this file stays pure (no database), so it is unit-tested.
 */
const master = () => Buffer.from(process.env.DATA_KEY || "", "hex");

function seal(key: Buffer, v: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const d = Buffer.concat([c.update(v, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), d]).toString("base64");
}
function open(key: Buffer, s: string): string | null {
  try {
    const b = Buffer.from(s, "base64");
    if (b.length < 29) return null;
    const d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

// ---------------- company keys ----------------
let ring = new Map<string, Buffer>();
/** Replace the whole keyring (a removed company key disappears too). Called by lib/db.ts. */
export const setKeyring = (keys: Map<string, Buffer>) => { ring = keys; };
export const addKey = (cid: string, key: Buffer) => { ring.set(cid, key); };
export const hasKey = (cid: unknown) => !!cid && ring.has(String(cid));
export const keyFor = (cid: string) => ring.get(cid);
export const newKey = () => randomBytes(32);
/** A company key, wrapped with DATA_KEY (or with `withKey`, when rotating the master key). */
export const wrapKey = (k: Buffer, withKey: Buffer = master()) => seal(withKey, k.toString("hex"));
export const unwrapKey = (w: string, withKey: Buffer = master()) => {
  const hex = open(withKey, w);
  return hex && /^[0-9a-f]{64}$/.test(hex) ? Buffer.from(hex, "hex") : null;
};

/** Encrypt. With a company id whose key is loaded: that company's key ("v2:"); otherwise DATA_KEY (older format). */
export const enc = (v?: string | null, cid?: unknown) => {
  if (!v) return v;
  const id = cid ? String(cid) : "";
  const k = id ? ring.get(id) : undefined;
  return k ? `v2:${id}:${seal(k, v)}` : seal(master(), v);
};

/** Decrypt either format. Something that isn't ciphertext (very old plain values) comes back as it is; a value whose
 *  company key is gone (shredded) or not loaded comes back as the ciphertext, never as someone else's plaintext. */
export const dec = (v?: string | null) => {
  if (!v) return v;
  if (v.startsWith("v2:")) {
    const i = v.indexOf(":", 3);
    const k = i > 3 ? ring.get(v.slice(3, i)) : undefined;
    return (k && open(k, v.slice(i + 1))) ?? v;
  }
  return open(master(), v) ?? v;
};

/** Which company key sealed a value ("" = the older DATA_KEY format). */
export const keyOf = (v?: string | null) => (v && v.startsWith("v2:") ? v.slice(3, v.indexOf(":", 3)) : "");

export const hmac = (v: string) =>
  createHmac("sha256", process.env.OTP_SECRET || "").update(v).digest("hex");
