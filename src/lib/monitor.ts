/**
 * Phase 9: error monitoring without a third-party SDK.
 * - Every unexpected server error becomes one JSON log line ({"level":"error",...}) that any log service can alert on,
 *   with a short reference the person sees ("Server error (ref 7K2P9Q)") so support can find it.
 * - With ALERT_WEBHOOK_URL set (Slack, Google Chat, Teams or Discord incoming webhook), a message is posted too:
 *   at most one per distinct error per 10 minutes and 30 per hour, so an outage doesn't flood the channel.
 * - Messages are scrubbed first: email addresses, PAN, long digit runs (account / Aadhaar / phone numbers) and
 *   connection strings never leave the server. Request bodies and headers are never included.
 * No Node-only imports: this also runs in the Edge build of instrumentation.ts.
 */
const SCRUB: [RegExp, string][] = [
  [/mongodb(\+srv)?:\/\/[^\s"']+/gi, "mongodb://[hidden]"],
  [/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]"],
  [/\b[A-Z]{5}\d{4}[A-Z]\b/g, "[pan]"],
  [/\b\d{9,18}\b/g, "[number]"],
  [/(bearer|token|secret|password|key)(["'\s:=]+)[^\s"',}]+/gi, "$1$2[hidden]"],
];
export const scrub = (s: string) => SCRUB.reduce((t, [re, to]) => t.replace(re, to), s);

const ALPHA = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export function newRef() {
  const b = new Uint8Array(6);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => ALPHA[x % ALPHA.length]).join("");
}

const seen = new Map<string, number>();
let hour = { start: 0, n: 0 };
/** May this alert go out now? (pure on its inputs, exported for tests) */
export function allowAlert(sig: string, now = Date.now()) {
  if (now - hour.start > 3600_000) hour = { start: now, n: 0 };
  const last = seen.get(sig);
  if ((last && now - last < 600_000) || hour.n >= 30) return false;
  if (seen.size > 500) seen.clear();
  seen.set(sig, now);
  hour.n++;
  return true;
}

export async function reportError(err: unknown, where: string, extra: Record<string, string | number | undefined> = {}) {
  const ref = newRef();
  try {
    const e = err as { name?: string; message?: string; stack?: string; code?: unknown; digest?: string };
    const msg = scrub(String(e?.message ?? err)).slice(0, 500);
    const stack = scrub(String(e?.stack ?? "")).split("\n").slice(1, 6).map((l) => l.trim()).join(" | ").slice(0, 800);
    console.error(JSON.stringify({ level: "error", at: new Date().toISOString(), ref, where, name: e?.name, code: e?.code, digest: e?.digest, msg, stack, ...extra, version: process.env.APP_VERSION }));
    const url = process.env.ALERT_WEBHOOK_URL;
    if (url && allowAlert(`${where}|${e?.name}|${msg.slice(0, 120)}`)) {
      const text = `Layerix error ${ref} in ${where}: ${e?.name ?? "Error"}: ${msg.slice(0, 300)}`;
      // "text" works for Slack and Google Chat, "content" for Discord; Teams workflows read "text"
      await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, content: text }), signal: AbortSignal.timeout(4000) }).catch(() => {});
    }
  } catch { /* monitoring must never break the request */ }
  return ref;
}
