import { z } from "zod";
import { db } from "@/lib/db";
import { Company, GeoSite } from "@/lib/models";
import { handler, body, ok } from "@/lib/api";
import { requireHrAdmin } from "@/lib/auth";
import { DEFAULT_KEEP_DAYS, DEFAULT_MAX_ACC } from "@/lib/geo";
import { audit } from "@/lib/audit";

// Phase 8.3: the company's GPS check-in policy (company-wide HR). Locations themselves are set by HR and managers
// under /api/attendance/sites, each for the people they manage.
export const GET = handler(async () => {
  const u = await requireHrAdmin();
  await db();
  const co = await Company.findById(u.cid).select("geo").lean<{ geo?: { on?: boolean; keepDays?: number; maxAcc?: number } }>();
  return ok({ on: !!co?.geo?.on, keepDays: co?.geo?.keepDays ?? DEFAULT_KEEP_DAYS, maxAcc: co?.geo?.maxAcc ?? DEFAULT_MAX_ACC, sites: await GeoSite.countDocuments({ cid: u.cid }) });
});

export const PUT = handler(async (req: Request) => {
  const u = await requireHrAdmin();
  const d = await body(req, z.object({ on: z.boolean(), keepDays: z.number().int().min(7).max(365), maxAcc: z.number().int().min(20).max(500) }));
  await db();
  await Company.updateOne({ _id: u.cid }, { $set: { "geo.on": d.on, "geo.keepDays": d.keepDays, "geo.maxAcc": d.maxAcc } });
  await audit(u, "update", "settings", u.cid, `GPS check-in ${d.on ? "on" : "off"}: locations kept ${d.keepDays} days, accuracy ${d.maxAcc} m`);
  return ok(d);
});
