// S3-compatible object storage: AWS S3, Cloudflare R2, Wasabi, Backblaze B2, MinIO (often on a NAS), Synology C2.
// AWS Signature Version 4, written out here (no SDK) and unit-tested against AWS's published example.
import { createHash, createHmac } from "node:crypto";
import { safeRequest } from "./netguard.ts";

export type S3Config = { endpoint: string; region: string; bucket: string; accessKey: string; secretKey: string; pathStyle?: boolean; allowPrivate?: boolean };

const sha256 = (b: string | Uint8Array) => createHash("sha256").update(b).digest("hex");
const hmac = (k: string | Buffer, s: string) => createHmac("sha256", k).update(s).digest();
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);

/** SigV4 Authorization header for one request. `headers` must include host and x-amz-date. */
export function signV4(o: { method: string; path: string; query?: string; headers: Record<string, string>; payloadHash: string; region: string; accessKey: string; secretKey: string; service?: string }) {
  const service = o.service ?? "s3";
  const date = o.headers["x-amz-date"], day = date.slice(0, 8);
  const names = Object.keys(o.headers).map((h) => h.toLowerCase()).sort();
  const lower = Object.fromEntries(Object.entries(o.headers).map(([k, v]) => [k.toLowerCase(), v]));
  const canonical = [o.method, o.path, o.query ?? "", names.map((h) => `${h}:${String(lower[h]).trim()}\n`).join(""), names.join(";"), o.payloadHash].join("\n");
  const scope = `${day}/${o.region}/${service}/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", date, scope, sha256(canonical)].join("\n");
  const key = hmac(hmac(hmac(hmac(`AWS4${o.secretKey}`, day), o.region), service), "aws4_request");
  const sig = createHmac("sha256", key).update(toSign).digest("hex");
  return `AWS4-HMAC-SHA256 Credential=${o.accessKey}/${scope}, SignedHeaders=${names.join(";")}, Signature=${sig}`;
}

export function s3Client(c: S3Config) {
  const base = new URL(c.endpoint);
  const urlFor = (key: string) => {
    const k = key.split("/").map(enc).join("/");
    return c.pathStyle !== false ? { host: base.host, path: `${base.pathname.replace(/\/+$/, "")}/${enc(c.bucket)}/${k}` } : { host: `${c.bucket}.${base.host}`, path: `/${k}` };
  };
  async function send(method: string, key: string, body?: Uint8Array, extra: Record<string, string> = {}) {
    const { host, path } = urlFor(key);
    const payloadHash = sha256(body ?? "");
    const headers: Record<string, string> = { host, "x-amz-date": new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, ""), "x-amz-content-sha256": payloadHash, ...extra };
    headers.authorization = signV4({ method, path, headers: { ...headers }, payloadHash, region: c.region, accessKey: c.accessKey, secretKey: c.secretKey });
    return safeRequest(`${base.protocol}//${host}${path}`, { method, headers, body, allowPrivate: c.allowPrivate });
  }
  const fail = (what: string, s: number, b: Buffer) => {
    const code = b.toString("utf8").match(/<Code>([^<]+)<\/Code>/)?.[1] ?? "";
    return new Error(s === 403 ? `Access denied by the bucket (${code || "check the keys and bucket policy"})` : s === 404 && code === "NoSuchBucket" ? "That bucket doesn't exist" : `${what} failed (HTTP ${s}${code ? ` ${code}` : ""})`);
  };
  return {
    async put(key: string, bytes: Uint8Array, type: string) {
      const r = await send("PUT", key, bytes, { "content-type": type });
      if (![200, 201, 204].includes(r.status)) throw fail("Upload", r.status, r.body);
      return key;
    },
    async get(ref: string) {
      const r = await send("GET", ref);
      if (r.status === 404) return null;
      if (r.status !== 200) throw fail("Download", r.status, r.body);
      return new Uint8Array(r.body);
    },
    async remove(ref: string) {
      const r = await send("DELETE", ref);
      if (![200, 204, 404].includes(r.status)) throw fail("Delete", r.status, r.body);
    },
  };
}
