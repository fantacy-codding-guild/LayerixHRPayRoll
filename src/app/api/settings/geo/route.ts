import { z } from "zod";
import { db } from "@/lib/db";
import { Company } from "@/lib/models";
import { handler, body, ok } from "@/lib/api";
import { requireHrAdmin } from "@/lib/auth";
import { DEFAULT_KEEP_DAYS, DEFAULT_MAX_ACC } from "@/lib/geo";
import { audit } from "@/lib/audit";

const siteZ = z.object({
  name: z.string().trim().min(2, "Office name").max(60),
  lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180),
  r: z.number().int().min(30, "Radius at least 30 m").max(2000, "Radius at most 2 km"),
});

// Phase 8.3: GPS check-in settings (company-wide HR)
export const GET = handler(async () => {
  const u = await requireHrAdmin();
  await db();
  const co = await Company.findById(u.cid).select("geo").lean<{ geo?: Record<string, unknown> }>();
  return ok({ on: false, keepDays: DEFAULT_KEEP_DAYS, maxAcc: DEFAULT_MAX_ACC, sites: [], ...(co?.geo ?? {}) });
});

export const PUT = handler(async (req: Request) => {
  const u = await requireHrAdmin();
  const d = await body(req, z.object({
    on: z.boolean(), keepDays: z.number().int().min(7).max(365), maxAcc: z.number().int().min(20).max(500),
    sites: z.array(siteZ).max(50),
  }).refine((x) => !x.on || x.sites.length > 0, "Add at least one office before turning GPS check-in on"));
  await db();
  await Company.updateOne({ _id: u.cid }, { $set: { geo: d } });
  await audit(u, "update", "settings", u.cid, `GPS check-in ${d.on ? "on" : "off"}: ${d.sites.length} office(s), locations kept ${d.keepDays} days, accuracy ${d.maxAcc} m`);
  return ok(d);
});
