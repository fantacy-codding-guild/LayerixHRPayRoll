import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "crypto";

// AES-256-GCM for sensitive fields (PAN, bank account). DATA_KEY = 64 hex chars.
const key = () => Buffer.from(process.env.DATA_KEY || "", "hex");

export const enc = (v?: string | null) => {
  if (!v) return v;
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const d = Buffer.concat([c.update(v, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), d]).toString("base64");
};

export const dec = (v?: string | null) => {
  if (!v) return v;
  try {
    const b = Buffer.from(v, "base64");
    const d = createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
  } catch {
    return v;
  }
};

export const hmac = (v: string) =>
  createHmac("sha256", process.env.OTP_SECRET || "").update(v).digest("hex");
