// Outbound HTTP for company-supplied storage servers (NAS WebDAV, S3-compatible). The company types the address, so
// without a guard it could point our server at internal services (cloud metadata at 169.254.169.254, the database,
// the office LAN). This client:
//   - checks the address the host name ACTUALLY resolves to, at connect time (so DNS rebinding can't slip past)
//   - refuses private, loopback, link-local, CGNAT, multicast and reserved ranges
//   - allows plain http only when private addresses are allowed (self-hosted inside the office: ALLOW_PRIVATE_STORAGE=true)
//   - never follows redirects, and caps response size and time
import http from "node:http";
import https from "node:https";
import dns from "node:dns";
import net from "node:net";

const blocked = new net.BlockList();
for (const [a, p] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) blocked.addSubnet(a, p, "ipv4");
for (const [a, p] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["64:ff9b::", 96], ["2001:db8::", 32]] as const) blocked.addSubnet(a, p, "ipv6");

// Never allowed, even self-hosted: cloud metadata services and other link-local / unspecified addresses
const never = new net.BlockList();
never.addSubnet("169.254.0.0", 16, "ipv4"); never.addSubnet("0.0.0.0", 8, "ipv4"); never.addSubnet("fe80::", 10, "ipv6"); never.addAddress("::", "ipv6");
export function isNeverIp(ip: string) {
  const m = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (m) return never.check(m[1], "ipv4");
  const v = net.isIP(ip);
  return !v || never.check(ip, v === 6 ? "ipv6" : "ipv4");
}

/** True when an IP literal is private / internal (IPv4-mapped IPv6 is checked as IPv4). */
export function isPrivateIp(ip: string) {
  const m = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (m) return blocked.check(m[1], "ipv4");
  const v = net.isIP(ip);
  if (!v) return true;
  return blocked.check(ip, v === 6 ? "ipv6" : "ipv4");
}

export const allowPrivateStorage = () => process.env.ALLOW_PRIVATE_STORAGE === "true";

/** Checks a company-supplied server address before saving it. Returns an error message, or null. */
export function urlProblem(raw: string, allowPrivate = allowPrivateStorage()): string | null {
  let u: URL;
  try { u = new URL(raw); } catch { return "Enter a full address, like https://nas.yourcompany.com:5006/LayerixHR"; }
  if (u.protocol !== "https:" && !(allowPrivate && u.protocol === "http:")) return "The address must start with https:// (files and passwords must travel encrypted)";
  if (u.username || u.password) return "Don't put the user name or password in the address: use the fields for them";
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host) && isNeverIp(host)) return "That address isn't allowed";
  if (!allowPrivate && (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || (net.isIP(host) && isPrivateIp(host))))
    return "That address is on a private network, which the payroll server can't reach. Use the NAS's public HTTPS address (see the guide).";
  return null;
}

export type SafeRes = { status: number; headers: http.IncomingHttpHeaders; body: Buffer };

export function safeRequest(url: string, o: { method: string; headers?: Record<string, string>; body?: Uint8Array; allowPrivate?: boolean; timeoutMs?: number; maxBytes?: number } ): Promise<SafeRes> {
  const allowPrivate = o.allowPrivate ?? allowPrivateStorage();
  const bad = urlProblem(url, allowPrivate);
  if (bad) return Promise.reject(new Error(bad));
  const u = new URL(url);
  const lib = u.protocol === "https:" ? https : http;
  const lookup: net.LookupFunction = (hostname, opts, cb) =>
    dns.lookup(hostname, { all: true }, (err, addrs) => {
      if (err) return cb(err, "", 4);
      const list = addrs as dns.LookupAddress[];
      const okAddr = list.find((a) => !isNeverIp(a.address) && (allowPrivate || !isPrivateIp(a.address)));
      if (!okAddr || list.some((a) => isNeverIp(a.address)) || (!allowPrivate && list.some((a) => isPrivateIp(a.address)))) return cb(new Error("That server resolves to a private network address, which isn't allowed"), "", 4);
      if ((opts as { all?: boolean }).all) return (cb as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, [okAddr]);
      cb(null, okAddr.address, okAddr.family);
    });
  return new Promise((resolve, reject) => {
    const req = lib.request(u, { method: o.method, headers: { ...(o.headers ?? {}), ...(o.body ? { "content-length": String(o.body.length) } : {}) }, lookup, timeout: o.timeoutMs ?? 20_000 }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (c: Buffer) => {
        size += c.length;
        if (size > (o.maxBytes ?? 12 * 1024 * 1024)) { req.destroy(new Error("The server sent too much data")); return; }
        chunks.push(c);
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("The storage server didn't answer in time")));
    req.on("error", reject);
    if (o.body) req.write(Buffer.from(o.body));
    req.end();
  });
}
