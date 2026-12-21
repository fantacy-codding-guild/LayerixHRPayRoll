import { z } from "zod";
import { db } from "@/lib/db";
import { Att, Company, User } from "@/lib/models";
import { handler, body, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { DEFAULT_KEEP_DAYS, GEO_NOTICE, GEO_NOTICE_V } from "@/lib/geo";
import { audit } from "@/lib/audit";
import { sitesForEmp } from "@/lib/geosites";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

// Phase 8.3: the location notice, your consent, and your company's offices (names only)
export const GET = handler(async () => {
  const u = await requireUser();
  await db();
  const [co, me] = await Promise.all([Company.findById(u.cid).select("geo").lean<A>(), User.findById(u._id).select("geoOk").lean<A>()]);
  return ok({
    on: !!co?.geo?.on, notice: GEO_NOTICE, v: GEO_NOTICE_V, keepDays: co?.geo?.keepDays ?? DEFAULT_KEEP_DAYS,
    consent: me?.geoOk?.v === GEO_NOTICE_V, consentAt: me?.geoOk?.at ?? null, sites: (await sitesForEmp(u.cid, u)).map((s) => s.name),
  });
});

// give consent to this version of the notice, or withdraw it (stored locations are erased at once)
export const POST = handler(async (req: Request) => {
  const u = await requireUser();
  const { consent, v } = await body(req, z.object({ consent: z.boolean(), v: z.number().int().optional() }));
  await db();
  if (consent) {
    if (v !== GEO_NOTICE_V) return ok({ consent: false, v: GEO_NOTICE_V }); // the notice changed: read it again
    await User.updateOne({ _id: u._id }, { $set: { geoOk: { at: new Date(), v: GEO_NOTICE_V } } });
    await audit(u, "consent", "location", u._id, `Agreed to the location notice v${GEO_NOTICE_V}`);
    return ok({ consent: true });
  }
  await User.updateOne({ _id: u._id }, { $unset: { geoOk: 1 } });
  const r = await Att.updateMany({ uid: u._id, $or: [{ "gin.la": { $exists: true } }, { "gout.la": { $exists: true } }] },
    { $unset: { "gin.la": 1, "gin.lo": 1, "gin.acc": 1, "gout.la": 1, "gout.lo": 1, "gout.acc": 1 } });
  await audit(u, "consent", "location", u._id, `Withdrew location consent; ${r.modifiedCount} day(s) of stored locations erased`);
  return ok({ consent: false, erased: r.modifiedCount });
});
