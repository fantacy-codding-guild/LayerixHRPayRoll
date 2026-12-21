import { db } from "@/lib/db";
import { PlatformAudit } from "@/lib/models";
import { handler, ok } from "@/lib/api";
import { requirePlatform } from "@/lib/platform";

// what platform operators did, newest first (Phase 7.8)
export const GET = handler(async (req: Request) => {
  await requirePlatform();
  await db();
  const before = new URL(req.url).searchParams.get("before");
  const rows = await PlatformAudit.find(before && !isNaN(Date.parse(before)) ? { at: { $lt: new Date(before) } } : {}).sort({ at: -1 }).limit(200).lean();
  return ok({ rows });
});
