/**
 * Phase 8.4: punches from biometric devices (eSSL, ZKTeco, Realtime... usually through their push / cloud gateway).
 *   POST /api/biometric/events   x-api-key: lxb_...   { device?, events: [{ id, code, ts, dir? }] }
 * - The key identifies the company; only its hash is stored. Revoked keys stop at once.
 * - id is the device's own event id: the same event sent again is ignored (idempotent), so retries are safe.
 * - Replays are refused: events older than 7 days, or more than 10 minutes in the future, are rejected.
 * - code is the person's number on the device: User.bioId, else the employee code (eid).
 * - First punch of the day = in time, last punch = out time; the day is marked present. Days filled by a manager or
 *   HR, and locked months, are never changed.
 */
import { createHash, randomBytes } from "crypto";
import { Att, BioEvent, BioKey, Company, User } from "./models";
import { HttpError } from "./api";
import { isLocked } from "./workflow";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
export const MAX_AGE_MS = 7 * 86400_000;
export const MAX_AHEAD_MS = 10 * 60_000;

// keys are 256-bit random, so a plain SHA-256 is the right lookup hash (no password stretching needed)
export const keyHash = (k: string) => createHash("sha256").update(k).digest("hex");
export function newBioKey() {
  const k = `lxb_${randomBytes(32).toString("base64url")}`;
  return { key: k, kh: keyHash(k), pre: k.slice(0, 10) };
}

export async function keyFor(header: string | null) {
  const k = (header || "").trim();
  if (!/^lxb_[\w-]{43}$/.test(k)) throw new HttpError(401, "Missing or invalid x-api-key");
  const row: A = await BioKey.findOne({ kh: keyHash(k), revokedAt: { $exists: false } }).lean();
  if (!row) throw new HttpError(401, "Missing or invalid x-api-key");
  return row;
}

/** IST date and HH:MM of an instant. */
export function istOf(t: Date) {
  const s = new Date(t.getTime() + 5.5 * 3600_000).toISOString();
  return { d: s.slice(0, 10), hm: s.slice(11, 16) };
}

/** Why this punch time is refused, or null. */
export function rejectTs(ts: Date, now: number) {
  if (isNaN(ts.getTime())) return "bad time";
  if (ts.getTime() < now - MAX_AGE_MS) return "older than 7 days";
  if (ts.getTime() > now + MAX_AHEAD_MS) return "in the future";
  return null;
}

export type Punch = { id: string; code: string; ts: string | number; dir?: "in" | "out" };

export async function ingest(key: A, events: Punch[]) {
  const now = Date.now();
  const co: A = await Company.findById(key.cid).select("lockedMonths").lean();
  const codes = [...new Set(events.map((e) => e.code))];
  const people: A[] = await User.find({ cid: key.cid, role: "emp", deletedAt: { $exists: false }, $or: [{ bioId: { $in: codes } }, { eid: { $in: codes } }] }).select("bioId eid exited").lean();
  const byCode = new Map<string, A>();
  for (const p of people) { if (p.eid) byCode.set(p.eid, p); }
  for (const p of people) { if (p.bioId) byCode.set(p.bioId, p); } // bioId wins over a clashing employee code
  const out = { accepted: 0, duplicate: 0, unknown: 0, rejected: 0, skipped: 0 };
  // oldest first, so in / out come out right when a batch holds a whole day
  const list = events.map((e) => ({ ...e, t: new Date(typeof e.ts === "number" ? (e.ts < 1e12 ? e.ts * 1000 : e.ts) : e.ts) })).sort((a, b) => a.t.getTime() - b.t.getTime());
  for (const e of list) {
    const p = byCode.get(e.code);
    const bad = rejectTs(e.t, now);
    const st = bad ? "rejected" : !p ? "unknown" : "ok";
    try {
      await BioEvent.create({ cid: key.cid, eid: e.id, code: e.code, uid: p?._id, ts: isNaN(e.t.getTime()) ? undefined : e.t, dir: e.dir, key: key._id, st });
    } catch (x) {
      if ((x as { code?: number }).code === 11000) { out.duplicate++; continue; }
      throw x;
    }
    if (bad) { out.rejected++; continue; }
    if (!p) { out.unknown++; continue; }
    const { d, hm } = istOf(e.t);
    if (isLocked(co, d.slice(0, 7))) { out.skipped++; await BioEvent.updateOne({ cid: key.cid, eid: e.id }, { $set: { st: "locked" } }); continue; }
    let row: A;
    try {
      row = await Att.findOneAndUpdate({ uid: p._id, d, by: { $exists: false } }, { $min: { tin: hm }, $setOnInsert: { cid: key.cid, src: "bio" } }, { upsert: true, returnDocument: "after" }).lean();
    } catch (x) {
      // a manager or HR filled this day (the unique uid + day row exists with `by`): leave it
      if ((x as { code?: number }).code === 11000) { out.skipped++; await BioEvent.updateOne({ cid: key.cid, eid: e.id }, { $set: { st: "kept-manual" } }); continue; }
      throw x;
    }
    if (!row.s) await Att.updateOne({ _id: row._id, s: { $in: [null, ""] } }, { $set: { s: "P" } });
    if (hm > row.tin && e.dir !== "in") await Att.updateOne({ _id: row._id }, { $max: { tout: hm } });
    out.accepted++;
  }
  await BioKey.updateOne({ _id: key._id }, { $set: { last: new Date() }, $inc: { n: out.accepted } });
  return out;
}
