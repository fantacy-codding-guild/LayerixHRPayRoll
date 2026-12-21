/**
 * Shared rate limit (Phase 7). Counters live in the database, so every server instance (and every restart) sees the
 * same count: an attacker can't get a fresh allowance by hitting another instance. Sliding window: this window's count
 * plus the previous window's, weighted by how much of it still overlaps, so there's no burst at the window edge.
 * If the database can't be reached, a per-instance memory counter still limits (never "no limit at all").
 * Phase 8 can swap the store for Redis behind the same `limited()`.
 */
import mongoose from "mongoose";
import { db } from "./db";

type Hit = { _id: string; n: number; exp: Date };
let indexed = false;
async function col() {
  await db();
  const c = mongoose.connection.db!.collection<Hit>("ratelimits");
  if (!indexed) { indexed = true; await c.createIndex({ exp: 1 }, { expireAfterSeconds: 0 }).catch(() => { indexed = false; }); }
  return c;
}

// fallback when the database is unavailable
const mem = new Map<string, number[]>();
function memLimited(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const a = (mem.get(key) ?? []).filter((t) => now - t < windowMs);
  a.push(now);
  mem.set(key, a);
  if (mem.size > 20000) mem.clear();
  return a.length > max;
}

/** Counts this attempt; true when `key` went over `max` in the last `windowMs`. */
export async function limited(key: string, max: number, windowMs: number): Promise<boolean> {
  const now = Date.now();
  const win = Math.floor(now / windowMs);
  try {
    const c = await col();
    const cur = await c.findOneAndUpdate(
      { _id: `${key}|${win}` },
      { $inc: { n: 1 }, $setOnInsert: { exp: new Date((win + 2) * windowMs) } },
      { upsert: true, returnDocument: "after" },
    );
    const prev = await c.findOne({ _id: `${key}|${win - 1}` });
    const overlap = 1 - (now - win * windowMs) / windowMs;
    return (cur?.n ?? 1) + (prev?.n ?? 0) * overlap > max;
  } catch {
    return memLimited(key, max, windowMs);
  }
}

/**
 * The caller's IP as the nearest trusted proxy saw it. The first x-forwarded-for entry is written by the client and can
 * be anything, so it is never trusted: we take the entry `TRUST_PROXY_HOPS` from the right (default 1: the address our
 * own proxy appended). x-real-ip (set by Vercel and nginx) wins when present.
 */
export const ipOf = (req: Request) => {
  const real = req.headers.get("x-real-ip")?.trim();
  if (real) return real;
  const xff = (req.headers.get("x-forwarded-for") || "").split(",").map((s) => s.trim()).filter(Boolean);
  const hops = Math.max(1, Number(process.env.TRUST_PROXY_HOPS) || 1);
  return xff[xff.length - hops] ?? xff[0] ?? "local";
};
