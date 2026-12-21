import { z } from "zod";
import { db } from "@/lib/db";
import { Att, Company, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { isLocked } from "@/lib/workflow";
import { nowTimeIST, todayIST } from "@/lib/dates";
import { atSite, DEFAULT_MAX_ACC, GEO_NOTICE_V, rejectFix, round4 } from "@/lib/geo";
import { limited } from "@/lib/ratelimit";
import { sitesForEmp } from "@/lib/geosites";
import { audit } from "@/lib/audit";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

/**
 * Phase 8.3: check in or out from the app at an office, with consent. Marks today present with the time; the fix is
 * kept rounded (about 11 m) until the company's retention period ends. Refused when the location looks simulated.
 */
export const POST = handler(async (req: Request) => {
  const u = await requireUser();
  if (u.role !== "emp") throw new HttpError(403, "Check-in is for employees");
  const f = await body(req, z.object({
    dir: z.enum(["in", "out"]), lat: z.number(), lng: z.number(), acc: z.number().nonnegative().max(100000),
    ts: z.number().int().positive(), mock: z.boolean().optional(),
  }));
  if (await limited(`checkin:${u._id}`, 20, 60_000)) throw new HttpError(429, "Too many tries. Wait a minute.");
  await db();
  const [co, me] = await Promise.all([
    Company.findById(u.cid).select("geo lockedMonths").lean<A>(),
    User.findById(u._id).select("geoOk").lean<A>(),
  ]);
  if (!co?.geo?.on) throw new HttpError(403, "Your company doesn't use GPS check-in. Mark attendance the usual way.");
  if (me?.geoOk?.v !== GEO_NOTICE_V) throw new HttpError(403, "Agree to the location notice first (in the app's attendance screen).");
  const d = todayIST();
  if (isLocked(co, d.slice(0, 7))) throw new HttpError(403, "Payroll for this month is locked");

  const now = Date.now();
  const prevRow: A = await Att.findOne({ uid: u._id, $or: [{ "gin.la": { $exists: true } }, { "gout.la": { $exists: true } }] }).sort({ d: -1 }).select("gin gout").lean();
  const last = [prevRow?.gout, prevRow?.gin].find((g: A) => g?.la !== undefined && g?.at);
  const why = rejectFix(f, now, co.geo.maxAcc ?? DEFAULT_MAX_ACC, last ? { lat: last.la, lng: last.lo, at: new Date(last.at).getTime() } : null);
  if (why) {
    if (f.mock || /previous check-in/.test(why)) await audit(u, "checkin-refused", "attendance", u._id, why.slice(0, 120));
    throw new HttpError(400, why);
  }
  const at = atSite(await sitesForEmp(u.cid, u), f); // everyone's + their branch / department / team / manager's locations
  if (!at.ok) throw new HttpError(400, at.why);

  const fix = { la: round4(f.lat), lo: round4(f.lng), acc: Math.round(f.acc), site: at.site.name, dist: at.dist, at: new Date(now) };
  const t = nowTimeIST();
  const ex: A = await Att.findOne({ uid: u._id, d });
  if (ex?.by) throw new HttpError(403, "Today was filled by your manager or HR and can't be changed from the app");
  if (f.dir === "in") {
    if (ex?.tin && ex?.gin) return ok({ already: true, tin: ex.tin, site: ex.gin.site });
    if (ex) await Att.updateOne({ _id: ex._id }, { $set: { s: ex.s || "P", tin: ex.tin || t, gin: fix, src: "gps" } });
    else await Att.create({ cid: u.cid, uid: u._id, d, s: "P", tin: t, gin: fix, src: "gps" });
    return ok({ dir: "in", time: ex?.tin || t, site: at.site.name, dist: at.dist });
  }
  if (!ex?.tin) throw new HttpError(400, "Check in first");
  if (t <= ex.tin) throw new HttpError(400, "Check-out must be after check-in");
  await Att.updateOne({ _id: ex._id }, { $set: { tout: t, gout: fix } });
  return ok({ dir: "out", time: t, site: at.site.name, dist: at.dist });
});
