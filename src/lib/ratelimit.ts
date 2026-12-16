// Small in-memory limiter (per server instance). Use Redis/Upstash if you run many instances.
const hits = new Map<string, number[]>();

export function limited(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const a = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  a.push(now);
  hits.set(key, a);
  if (hits.size > 20000) hits.clear();
  return a.length > max;
}

export const ipOf = (req: Request) => (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "local";
